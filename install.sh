#!/bin/sh
set -eu

REPO_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
MODS_DIR="${HERDR_MODS_DIR:-${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods}"
BIN_DIR="${BIN_DIR:-${PREFIX:-$HOME/.local}/bin}"
DATA_DIR="${DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/herdr-nvim}"
CONFIG_DIR="${CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/herdr-nvim}"
DRY_RUN=0
UNINSTALL=0
FORCE=0

usage() {
  cat <<EOF
Usage: $0 [options]
  --mods-dir DIR    Herdr mods directory (default: $MODS_DIR)
  --bin-dir DIR     Binary directory (default: $BIN_DIR)
  --data-dir DIR    Data directory (default: $DATA_DIR)
  --config-dir DIR  Config directory (default: $CONFIG_DIR)
  --dry-run         Print planned actions without modifying disk
  --uninstall       Remove installed overlay files (preserves bin/ and install.json)
  --force           Overwrite existing symlinks if present
  -h, --help        Show this help message
EOF
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --mods-dir)   MODS_DIR="$2"; shift 2 ;;
    --bin-dir)    BIN_DIR="$2"; shift 2 ;;
    --data-dir)   DATA_DIR="$2"; shift 2 ;;
    --config-dir) CONFIG_DIR="$2"; shift 2 ;;
    --dry-run)    DRY_RUN=1; shift ;;
    --uninstall)  UNINSTALL=1; shift ;;
    --force)      FORCE=1; shift ;;
    -h|--help)    usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '[dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

copy_file() {
  src="$1"
  dst="$2"
  dst_dir="$(dirname -- "$dst")"
  if [ -L "$dst" ] && [ "$FORCE" -ne 1 ]; then
    target="$(readlink "$dst" 2>/dev/null || true)"
    case "$target" in
      *"/.agents/"*)
        echo "Warning: skipping symlink into ~/.agents: $dst (use --force to overwrite)" >&2
        return 0
        ;;
    esac
  fi
  run mkdir -p "$dst_dir"
  run cp "$src" "$dst"
}

GEN_HASH="9223a52270863f6c"
HDR_HASH="cb2c134b2fd30d39"

if [ "$UNINSTALL" -eq 1 ]; then
  for f in main.js mod.json jsconfig.json .herdr-nvim activity.js icons.js material-icons.js; do
    [ -e "$MODS_DIR/herdr-nvim/$f" ] && run rm -f "$MODS_DIR/herdr-nvim/$f"
  done
  for f in "$REPO_DIR/mods/herdr-nvim/gen/$GEN_HASH"/*; do
    base="$(basename -- "$f")"
    [ -e "$MODS_DIR/herdr-nvim/gen/$GEN_HASH/$base" ] && run rm -f "$MODS_DIR/herdr-nvim/gen/$GEN_HASH/$base"
  done
  for f in main.js mod.json jsconfig.json .herdr-nvim; do
    [ -e "$MODS_DIR/herdr-nvim-header/$f" ] && run rm -f "$MODS_DIR/herdr-nvim-header/$f"
  done
  for f in main.js mod.json pane-base.js path.js; do
    [ -e "$MODS_DIR/herdr-nvim-header/gen/$HDR_HASH/$f" ] && run rm -f "$MODS_DIR/herdr-nvim-header/gen/$HDR_HASH/$f"
  done
  echo "Uninstalled herdr-nvim overlay (preserved bin/ and gen/*/install.json)."
  exit 0
fi

# Warn if upstream gen/<hash> differs from our overlay hash
if [ -d "$MODS_DIR/herdr-nvim/gen" ]; then
  for d in "$MODS_DIR/herdr-nvim/gen"/*; do
    [ -d "$d" ] || continue
    b="$(basename -- "$d")"
    if [ "$b" != "$GEN_HASH" ]; then
      echo "Warning: existing upstream gen/$b differs from overlay gen/$GEN_HASH" >&2
    fi
  done
fi

# 1. Install mods/herdr-nvim/ overlay (preserving bin/ and gen/*/install.json)
for f in main.js mod.json jsconfig.json .herdr-nvim activity.js icons.js material-icons.js; do
  copy_file "$REPO_DIR/mods/herdr-nvim/$f" "$MODS_DIR/herdr-nvim/$f"
done

for f in "$REPO_DIR/mods/herdr-nvim/gen/$GEN_HASH"/*; do
  base="$(basename -- "$f")"
  copy_file "$f" "$MODS_DIR/herdr-nvim/gen/$GEN_HASH/$base"
done

# 2. Install mods/herdr-nvim-header/ overlay & refresh pane-base.js if built-in pane mod exists
for f in main.js mod.json jsconfig.json .herdr-nvim; do
  copy_file "$REPO_DIR/mods/herdr-nvim-header/$f" "$MODS_DIR/herdr-nvim-header/$f"
done

for f in main.js mod.json pane-base.js path.js; do
  copy_file "$REPO_DIR/mods/herdr-nvim-header/gen/$HDR_HASH/$f" "$MODS_DIR/herdr-nvim-header/gen/$HDR_HASH/$f"
done

if [ -f "$MODS_DIR/pane/main.js" ]; then
  copy_file "$MODS_DIR/pane/main.js" "$MODS_DIR/herdr-nvim-header/gen/$HDR_HASH/pane-base.js"
fi

# 3. Prerequisite checks
if [ ! -x "$MODS_DIR/herdr-nvim/bin/herdr-nvim" ]; then
  echo "Note: $MODS_DIR/herdr-nvim/bin/herdr-nvim not found." >&2
  echo "      Install upstream herdr-nvim (1.4.0+) first, then re-run ./install.sh to apply this overlay." >&2
fi

if [ ! -d "$MODS_DIR/file-icons/icons" ]; then
  echo "Note: $MODS_DIR/file-icons/icons/ not found. Install herdr-file-icons for Material tree icons." >&2
fi

echo "Installed herdr-nvim overlay into $MODS_DIR"
