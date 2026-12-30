# Bayle desktop (Tauri)

Being rewritten in Rust. The Python version (Bayle 6.4) is kept on `legacy/python-engine`, the Qt one on
`legacy/qt-desktop`.

- `ui/`: the React interface (see `ui/README.md`). `src/api/BayleApi.ts` lists everything it asks of the app.
- `src-tauri/`: the Rust app: window, file dialogs, support logs and the signed updater. The interface's `engine_*`
  commands have no backend yet, so only the browser preview shows working pages.
- `src-tauri/resources/`: game definitions, the item list and the overhaul recipes, not bundled yet.

`pnpm dev` in `ui/` runs the interface on sample data. `npx @tauri-apps/cli@2.12.4 dev` here runs the app as Bayle Dev,
with its data in `%TEMP%\bayle-dev` (or `BAYLE_DATA`), never the real folder.
