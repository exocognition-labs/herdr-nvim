// Which files the AI agents are using right now, for the herdr-nvim tree.
//
//  - Writes (every agent): watchFolder(root), attributed to the working agent in
//    the shown space whose live folder holds the path (else the most recent).
//  - Reads and edits (Claude Code, exact): the agent's transcript is tailed every
//    second while it works; tool_use blocks become read / edit / scan, the newest
//    one without a tool_result is "now".
//  - Other agents: every 2 s while working, the last lines of their screen are
//    matched against files that exist under the root (a read, low confidence).
//  - Everything decays (edit hot 20 s, warm 5 min; read hot 8 s, warm 60 s) and
//    is capped at 200 entries. Polling stops when no agent works, and while the
//    window is hidden; `tick` (called from render) starts it again.

import { agents, checking, exec, hc, home, readTextFile, terminals, watchFolder, window } from "herdr";

const CAP = 200;
const SKIP = /(^|\/)(\.git|node_modules)(\/|$)/;
// App state and caches, anywhere under the root.
const NOISE_DIR = /(^|\/)(Library|\.Trash|\.cache|\.local|\.npm|\.cargo|\.claude|\.gemini)(\/|$)|(^|\/)\.config\/(herdr-app|herdr-core)(\/|$)|(^|\/)\.claude\.json[^/]*$/;
// Atomic-save, editor temp and bookkeeping files, by name.
const NOISE_FILE = [/\.tmp(\.\d+)*$/i, /^tmp[a-z0-9]{6,}$/i, /~$/, /\.sw[a-z]$/i, /\.lock$/i, /^\.DS_Store$/, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[^/]+)?$/i];
// rel: a path under the root (leading slash allowed).
const skipped = (rel) => SKIP.test(rel) || NOISE_DIR.test(rel) || NOISE_FILE.some((re) => re.test(rel.slice(rel.lastIndexOf("/") + 1)));
const COLORS = ["ansi4", "ansi5", "ansi6", "ansi3", "ansi2"];
const WINDOWS = { edit: [20000, 300000], read: [8000, 60000] };
const TAIL_BYTES = 262144;
const TRANSCRIPT_RETRY_MS = 5000;
const SCREEN_PATH = /(?:^|\s)([\w./~-]+\.\w{1,8})(?::\d+)?/g;

const norm = (p) => (p.length > 1 ? p.replace(/\/+$/, "") : p);
const inside = (path, dir) => path === dir || path.startsWith(dir === "/" ? "/" : `${dir}/`);
const join = (dir, rel) => (rel.startsWith("/") ? norm(rel) : norm(`${dir}/${rel.replace(/^\.\//, "")}`));

// "3s", "4m", "2h".
export function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
}

export class ActivityTracker {
  constructor() {
    this.root = null;
    this.gen = 0; // each root's watch loop
    this.life = 0; // every loop; the view closing ends them
    this.space = null;
    this.entries = new Map(); // abs path -> {kind, at, agent, useId, low}
    this.colors = new Map(); // agent address -> colour token
    this.sessions = new Map(); // agent address -> transcript state
    this.screens = new Map(); // agent address -> last screen text
    this.pending = new Map(); // agent address -> tool_use id in progress
    this.running = false;
    this.sig = "";
  }

  setRoot(root, cx) {
    this.root = root ? norm(root) : null;
    const gen = ++this.gen;
    this.entries.clear();
    this.pending.clear();
    this.sig = "";
    if (checking() || !this.root) return;
    const dir = this.root, life = this.life;
    cx.spawn(async (cx) => {
      for (;;) {
        const changed = await watchFolder(dir).catch(() => null);
        if (!changed || this.gen !== gen || this.life !== life) return;
        let touched = false;
        for (const raw of changed) {
          const path = norm(raw);
          if (path === dir || !inside(path, dir) || skipped(path.slice(dir.length))) continue;
          const agent = this.attribute(path);
          if (!agent) continue;
          this.touch(path, "edit", agent, { at: Date.now() });
          touched = true;
        }
        if (touched) {
          this.arm(cx);
          cx.notify();
        }
      }
    });
  }

  // The view is gone: every loop ends.
  close() {
    this.life++;
    this.gen++;
    this.running = false;
  }

  // Called from render: which space is shown, and start polling if an agent works.
  tick(cx, space) {
    this.space = space ?? null;
    this.arm(cx);
  }

  // ---- agents ---------------------------------------------------------------

  shown() {
    return agents().filter((a) => !this.space || a.space === this.space);
  }

  working() {
    return this.shown().filter((a) => a.status === "working");
  }

  colorOf(address) {
    if (!this.colors.has(address)) this.colors.set(address, COLORS[this.colors.size % COLORS.length]);
    return this.colors.get(address);
  }

  cwdOf(agent) {
    const t = terminals().find((x) => x.address === agent.address);
    const cwd = t?.cwd ?? t?.foreground?.cwd ?? null;
    return cwd ? norm(cwd) : null;
  }

  // The working agent a change under the root belongs to.
  attribute(path) {
    const working = this.working();
    if (!working.length) return null;
    const holds = working.filter((a) => {
      const cwd = this.cwdOf(a);
      return cwd && inside(path, cwd);
    });
    // Writes under the home folder itself are never blamed on an agent that
    // is just sitting in ~: only one working in a strict subfolder holding the path.
    if (this.root === norm(home())) {
      const h = norm(home());
      const sub = holds.filter((a) => this.cwdOf(a) !== h);
      if (!sub.length) return null;
      return sub.reduce((best, a) => ((a.since ?? 0) > (best.since ?? 0) ? a : best)).address;
    }
    const pool = holds.length ? holds : working;
    return pool.reduce((best, a) => ((a.since ?? 0) > (best.since ?? 0) ? a : best)).address;
  }

  // ---- entries --------------------------------------------------------------

  touch(path, kind, agent, { at, useId = null, low = false } = {}) {
    const old = this.entries.get(path);
    // A read never hides a newer edit of the same file.
    if (old && kind === "read" && old.kind === "edit" && old.at >= at && !useId) return;
    this.entries.delete(path);
    this.entries.set(path, { kind, at, agent, useId, low });
    while (this.entries.size > CAP) this.entries.delete(this.entries.keys().next().value);
  }

  stateOf(entry, now) {
    const agent = agents().find((a) => a.address === entry.agent);
    if (entry.useId && this.pending.get(entry.agent) === entry.useId && agent?.status === "working") return "now";
    const [hot, warm] = WINDOWS[entry.kind === "scan" ? "read" : entry.kind];
    const age = now - entry.at;
    return age < hot ? "hot" : age < warm ? "warm" : null;
  }

  describe(path, entry, now) {
    const level = this.stateOf(entry, now);
    if (!level) return null;
    const verb = entry.kind === "edit" ? "editing" : entry.kind === "scan" ? "searching" : "reading";
    return { path, level, kind: entry.kind, agent: entry.agent, color: this.colorOf(entry.agent), at: entry.at, verb, low: entry.low };
  }

  // {level: "now" | "hot" | "warm", kind, agent, color, at, verb, low} or null.
  getFileState(abs) {
    const entry = this.entries.get(norm(abs));
    return entry ? this.describe(norm(abs), entry, Date.now()) : null;
  }

  // The newest active file or search inside a folder (for its collapsed row).
  getFolderDot(absDir) {
    const dir = norm(absDir), now = Date.now();
    let best = null;
    for (const [path, entry] of this.entries) {
      if (path === dir || !inside(path, dir)) continue;
      const d = this.describe(path, entry, now);
      if (d && (!best || (d.level === "now" && best.level !== "now") || (d.level === best.level && d.at > best.at))) best = d;
    }
    return best;
  }

  // Newest first: files (not searches) that are hot or warm, "now" ahead of the rest.
  all() {
    const now = Date.now(), out = [];
    for (const [path, entry] of this.entries) {
      if (entry.kind === "scan") continue;
      const d = this.describe(path, entry, now);
      if (d) out.push(d);
    }
    return out.sort((a, b) => (b.level === "now") - (a.level === "now") || b.at - a.at);
  }

  getRecentList(limit = 6) {
    return this.all().slice(0, limit);
  }

  count() {
    return this.all().length;
  }

  // The newest file an agent has in progress (Follow AI).
  newestNow() {
    return this.all().find((d) => d.level === "now") ?? null;
  }

  // ---- polling --------------------------------------------------------------

  arm(cx) {
    if (checking() || this.running || !this.root) return;
    if (!this.working().length && !this.entries.size) return;
    if (window()?.visible === false) return;
    this.running = true;
    const life = this.life;
    cx.spawn(async (cx) => {
      let beat = 0;
      try {
        while (this.life === life) {
          if (window()?.visible === false) return;
          const working = this.working();
          if (working.length) {
            await Promise.all(working.map((a) => (a.app === "claude-code" ? this.poll(a) : beat % 2 === 0 ? this.scan(a) : null)).map((p) => p?.catch(() => {})));
          } else this.pending.clear();
          this.prune();
          const sig = this.signature();
          if (sig !== this.sig) {
            this.sig = sig;
            cx.notify();
          }
          if (!working.length && !this.entries.size) return;
          beat++;
          await cx.sleep(1000);
        }
      } finally {
        if (this.life === life) this.running = false;
      }
    });
  }

  prune() {
    const now = Date.now();
    for (const [path, entry] of this.entries) if (!this.stateOf(entry, now)) this.entries.delete(path);
  }

  signature() {
    const now = Date.now();
    return [...this.entries].map(([p, e]) => `${p}:${this.stateOf(e, now)}`).join("|");
  }

  // Claude Code: its transcript says exactly what it reads and edits.
  async poll(agent) {
    const s = await this.session(agent);
    if (!s?.transcript) return this.scan(agent); // not resolved: the screen is the fallback
    const r = await exec("tail", ["-c", String(TAIL_BYTES), s.transcript]);
    if (r.code !== 0) return;
    const lines = r.stdout.split("\n");
    if (lines.length > 1) lines.shift(); // the first line may be cut
    const cwd = s.cwd ?? this.cwdOf(agent) ?? this.root;
    const done = new Set();
    const uses = [];
    for (const line of lines) {
      if (!line.startsWith("{")) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      const content = msg.message?.content;
      if (!Array.isArray(content)) continue;
      const at = Date.parse(msg.timestamp) || Date.now();
      for (const block of content) {
        if (block?.type === "tool_result" && block.tool_use_id) done.add(block.tool_use_id);
        else if (block?.type === "tool_use" && block.id) uses.push({ block, at });
      }
    }
    for (const { block, at } of uses) {
      const input = block.input ?? {};
      let kind = null, raw = null;
      if (block.name === "Read") { kind = "read"; raw = input.file_path; }
      else if (block.name === "Edit" || block.name === "MultiEdit" || block.name === "Write") { kind = "edit"; raw = input.file_path; }
      else if (block.name === "NotebookEdit") { kind = "edit"; raw = input.notebook_path; }
      else if (block.name === "Grep" || block.name === "Glob") { kind = "scan"; raw = input.path; }
      if (!kind || typeof raw !== "string" || !raw) continue;
      const path = join(cwd, raw);
      if (!this.root || !inside(path, this.root) || skipped(path.slice(this.root.length))) continue;
      if (s.seen.has(block.id)) continue;
      // The first poll of a transcript shows only what is recent.
      if (Date.now() - at > 300000) { s.seen.add(block.id); continue; }
      s.seen.add(block.id);
      this.touch(path, kind, agent.address, { at, useId: block.id });
    }
    // The newest tool_use without a result is in progress.
    const last = uses.length ? uses[uses.length - 1].block.id : null;
    if (last && !done.has(last)) this.pending.set(agent.address, last);
    else this.pending.delete(agent.address);
  }

  // hc get -> pid -> ~/.claude/sessions/<pid>.json -> the transcript; kept per
  // agent, resolved again when its process changes.
  async session(agent) {
    const known = this.sessions.get(agent.address);
    if (known && (known.transcript || Date.now() - known.at < TRANSCRIPT_RETRY_MS)) {
      if (known.transcript) {
        // A new process (claude restarted in this terminal) needs a new lookup,
        // checked every 10 s.
        if (Date.now() - (known.checked ?? 0) < 10000) return known;
        known.checked = Date.now();
        const r = await hc(["get", agent.address, "--json"]).catch(() => null);
        let pid = null;
        try { pid = JSON.parse(r?.stdout ?? "{}").foreground?.pid ?? null; } catch {}
        if (pid === known.pid) return known;
      } else return known;
    }
    const s = { at: Date.now(), pid: null, transcript: null, cwd: null, seen: new Set() };
    this.sessions.set(agent.address, s);
    try {
      const r = await hc(["get", agent.address, "--json"]);
      s.pid = JSON.parse(r.stdout).foreground?.pid ?? null;
      if (s.pid) {
        const text = await readTextFile(`${home()}/.claude/sessions/${s.pid}.json`);
        const info = JSON.parse(text ?? "{}");
        if (info.sessionId && info.cwd) {
          s.cwd = norm(info.cwd);
          s.transcript = `${home()}/.claude/projects/${info.cwd.replace(/[^A-Za-z0-9]/g, "-")}/${info.sessionId}.jsonl`;
        }
      }
    } catch {}
    return s;
  }

  // Other agents: files named on the last lines of their screen that exist.
  async scan(agent) {
    const r = await hc(["read", agent.address, "--lines", "30"]);
    if (r.code !== 0) return;
    const text = r.stdout;
    if (this.screens.get(agent.address) === text) return;
    this.screens.set(agent.address, text);
    const cwd = this.cwdOf(agent), seen = new Set();
    for (const m of text.matchAll(SCREEN_PATH)) {
      const tok = m[1].replace(/^~\//, `${home()}/`);
      if (/^https?:|^\.\.?$/.test(tok) || tok.length > 200) continue;
      for (const base of cwd && cwd !== this.root ? [this.root, cwd] : [this.root]) {
        const abs = join(base, tok);
        if (inside(abs, this.root) && !skipped(abs.slice(this.root.length))) seen.add(abs);
      }
      if (seen.size >= 24) break;
    }
    if (!seen.size) return;
    // ls -dp: one line per path that exists, a trailing / for a folder.
    const found = await exec("ls", ["-dp", "--", ...seen]);
    for (const line of found.stdout.split("\n")) {
      if (!line || line.endsWith("/")) continue;
      const path = norm(line);
      const old = this.entries.get(path);
      if (old && old.kind === "edit" && Date.now() - old.at < 20000) continue;
      this.touch(path, "read", agent.address, { at: Date.now(), low: true });
    }
  }
}
