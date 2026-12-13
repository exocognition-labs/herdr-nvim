# herdr-nvim

Enhanced Herdr Neovim sidebar and pane header mods (`herdr-nvim` and `herdr-nvim-header`) adding Material file-type icons and a live **AI Activity** tracker (Claude Code transcript tailing, folder watch, and agent screen scanning) on top of upstream `herdr-nvim` (1.4.0+).

## Prerequisites

- **Upstream `herdr-nvim` (1.4.0+)** and **Neovim**: Provides `mods/herdr-nvim/bin/herdr-nvim` and `mods/herdr-nvim/gen/<hash>/install.json` (excluded from this repository). Install upstream `herdr-nvim` first, then run `./install.sh` to apply this overlay.
- **`herdr-file-icons`** (required for tree icons): `herdr-nvim/icons.js` loads SVGs from `$MODS_DIR/file-icons/icons/`.
- **Built-in `pane` mod**: `herdr-nvim-header` subclasses `pane-base.js` (refreshed from `$MODS_DIR/pane/main.js` during install if present).

## Installation

```sh
./install.sh
```

Options:
- `--mods-dir DIR` (or `HERDR_MODS_DIR`, default `${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods`)
- `--bin-dir DIR` (or `BIN_DIR`, default `${PREFIX:-$HOME/.local}/bin`)
- `--data-dir DIR` (or `DATA_DIR`, default `${XDG_DATA_HOME:-$HOME/.local/share}/herdr-nvim`)
- `--config-dir DIR` (or `CONFIG_DIR`, default `${XDG_CONFIG_HOME:-$HOME/.config}/herdr-nvim`)
- `--dry-run` — Print planned actions without modifying disk
- `--uninstall` — Remove installed overlay files without deleting `bin/herdr-nvim` or `gen/*/install.json`
- `-h`, `--help` — Show help

`install.sh` is an **overlay installer**: it preserves any existing `$MODS_DIR/herdr-nvim/bin/herdr-nvim` and `$MODS_DIR/herdr-nvim/gen/*/install.json` installed by upstream `herdr-nvim`. See `examples/install.json.template` for the expected upstream `install.json` schema.

## Credits & License

- Built on top of upstream `herdr-nvim` (1.4.0).
- Repository code: MIT License (`LICENSE`, Copyright (c) 2026 Exocognition Labs).
- Bundled Material Icon Theme lookup (`material-icons.js`): MIT License (`LICENSE-material-icon-theme.txt`, Copyright (c) 2025 Material Extensions, Material Icon Theme 5.40.0).
