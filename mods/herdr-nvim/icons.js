// Material file-type icons for the herdr-nvim tree: crisp 16px full-colour SVGs
// from mods/file-icons/icons/ (read only, never edited here), light variants when
// the appearance is light, open variants for expanded folders. The lookup is the
// one in mods/workspace-files/file-icon.js (ported from mods/file-icons/main.js);
// material-icons.js is a copy of that mod's table (a mod can't import another's files).
import { image } from "gpui-kit";
import { settings } from "herdr";
import ICONS from "./material-icons.js";

export const ICON_SIZE = 16;

const DIR = "mods/file-icons";
const bare = name => name.replace(/^__(.+)__$/, "$1").replace(/^[._-]/, "");
const opened = id => id.endsWith("_light") ? `${id.slice(0, -6)}-open_light` : `${id}-open`;
function lookup(table, key, dark) { return (dark ? undefined : ICONS.light[table][key]) ?? ICONS[table][key]; }
function iconPath(path, dir, open, dark) {
  const parts = path.toLowerCase().split("/"), name = parts[parts.length - 1];
  const table = dir ? "folderNames" : "fileNames", find = key => lookup(table, key, dark) ?? (dir ? lookup(table, bare(key), dark) : undefined);
  let id;
  for (let i = 0; !id && i < parts.length - 1; i++) id = find(parts.slice(i).join("/"));
  if (dir) {
    id ??= find(name) ?? ICONS.folder;
    return `${DIR}/icons/${open ? opened(id) : id}.svg`;
  }
  id ??= lookup(table, name, dark);
  for (let dot = name.indexOf("."); !id && dot !== -1; dot = name.indexOf(".", dot + 1)) id = lookup("fileExtensions", name.slice(dot + 1), dark);
  return `${DIR}/icons/${id ?? ICONS.file}.svg`;
}


// The icon's path for a file or folder (`path` may be absolute or just a name).
export function materialPath(path, dir, open) {
  return iconPath(path, dir, open, settings().dark !== false);
}

// A 16px coloured icon element for a tree row.
export function fileIcon(path, dir = false, open = false) {
  return image(materialPath(path, dir, open)).size(ICON_SIZE).flex_none();
}

// "#rrggbb" (or "#rrggbbaa") at `a` (0..1) opacity; other colour strings pass through.
export function alpha(color, a) {
  if (typeof color !== "string" || !/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color)) return color;
  return color.slice(0, 7) + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0");
}
