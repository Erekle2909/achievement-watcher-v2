# Archive & Delete games — design

**Date:** 2026-07-18
**Feature:** Give Achievement Watcher a modern two-stage "manage my shelf" flow —
**Archive** (reversible hide) and, only from inside the archive, **Delete forever**
(sends the emulator save folder to the Recycle Bin). Motivated by the common case of
games whose install was removed from disk while their achievement records live on in
AppData.

## Goals

- Discoverable, reversible **Archive** to declutter the main library without losing anything.
- An **Archived** view to see and **Restore** archived games.
- A deliberate, safety-gated **Delete forever** that truly removes a game's record but
  routes the precious save folder through the Windows Recycle Bin (recoverable until the
  bin is emptied), never a raw unlink.
- Reuse AW's proven hide mechanism; add the minimum new surface.

## Non-goals (YAGNI)

- No cloud/sync, no bulk multi-select (single-game actions first).
- No "installed vs not on disk" badge in v1 (noted as a fast-follow).
- No new Georgian strings invented here — new UI text ships in English; KA added later
  from founder-provided strings.

## Reality this builds on

- A game appears because its **unlock record** lives in an emulator save folder
  (`%APPDATA%\GSE Saves\<appid>`, `Goldberg SteamEmu Saves\<appid>`, the Public
  `Documents\Steam\{CODEX,RUNE}` roots, EMPRESS, SKIDROW, SmartSteamEmu, OnlineFix — the
  list in `app/parser/steam.js:68-79`), plus AW's own regenerable `steam_cache`.
- AW already hides games via `app/parser/blacklist.js` (`exclusion.db`), filtered in
  `app/parser/achievements.js` `makeList()`. Post the recent fix, blacklisting is now a
  purely user action. **Archive reuses this exclusion set as its store.**

## Architecture — units

**1. `app/parser/blacklist.js`** *(edit)* — add `remove(appid)` (and keep `add`,
`get`, `reset`). This is the only backend change Archive/Restore need: Archive =
`add(appid)`, Restore = `remove(appid)`.

**2. `app/parser/gameManage.js`** *(new, testable, no Electron import)* — the
permanent-delete core, dependency-injected for unit tests:
- `EMU_ROOTS` → the emulator save roots, defined here as its own constant that mirrors
  `app/parser/steam.js:68-79` (a comment cross-references it). Duplicated rather than
  refactored out of steam.js, to avoid touching the just-patched parser; the list is
  stable and any future addition updates both.
- `findSaveFolders(appid, { roots, fsx })` → array of existing `<root>\<appid>`
  directory paths across `roots` (defaults to `EMU_ROOTS`, injectable for tests).
- `planDelete(appid, { appDataPath, roots, fsx })` → `{ saveFolders:[...], cacheFiles:[...] }`
  describing exactly what a delete would remove (save folders → trash; cache `.db` +
  icon dir → outright). Pure; used to populate the confirm dialog.
- `deleteGameData(appid, { plan, trash, fsx })` → executes: `trash()` each save folder
  (injected; real impl = Electron `shell.trashItem`), `fsx.rm` each cache file. Returns
  `{ ok, trashed:[...], removed:[...], errors:[...] }`.

**3. `app/electron/ipc.js`** *(edit)* — add `shell` to the import and two handlers:
- `ipcMain.handle('plan-delete-game', (e, {appid}) => planDelete(...))` — returns the
  paths for the dialog.
- `ipcMain.handle('delete-game-forever', (e, {appid}) => deleteGameData(appid, {plan, trash: shell.trashItem, fsx}))`.
Archive/Restore/list stay renderer-side (they only call the already-required
`blacklist` + `getGameFromCache`).

**4. `app/ui/archive.js` + `app/ui/archive.css`** *(new)* — all renderer UI:
- Inject a hover **Archive** button (small box icon, top corner) onto each `.game-box`
  as the list builds; click → `blacklist.add(appid)`, slide-out the tile, toast.
- A header **"Archived (N)"** toggle that flips `#game-list` into archived mode: hide
  active tiles, render archived games rebuilt from cache via
  `achievements.getGameFromCache(appid, source, option)`. Each archived tile shows
  **Restore** (`blacklist.remove` → rebuild in active view) and **Delete forever**.
- **Delete confirm dialog**: lists the exact save folders (from `plan-delete-game`) and
  requires typing the game's name to enable the destructive button; on confirm →
  `delete-game-forever`, then drop the tile + toast summarizing what went to the Recycle
  Bin.

**5. `app/app.js`** *(edit)* — call `archive.attach(...)` where the game list is built
(hover buttons + header count), and rename the existing right-click `data-contextMenu0`
action label from "blacklist" to "Archive" (same `addToBlacklist`, now
`archive`-branded). Keep the right-click entry for muscle memory.

**6. `app/view/app.html`** *(edit)* — include `archive.css`/`archive.js` and add the
`Archived (N)` toggle element to the library header.

## Data flow

- **Archive:** tile hover-button/right-click → `blacklist.add(appid)` → tile removed
  from active grid → `exclusion.db` now contains appid → next `makeList()` filters it out.
- **Archived view:** read `blacklist.get()`, rebuild each via `getGameFromCache` → render.
- **Restore:** `blacklist.remove(appid)` → rebuild tile in active grid.
- **Delete forever (from archive only):** `plan-delete-game` → dialog shows paths →
  type-to-confirm → `delete-game-forever` trashes save folders + removes cache → also
  `blacklist.remove(appid)` (it's no longer archived, it's gone) → toast.

## Error handling

- Delete: per-target try/catch; a folder that fails to trash (locked/permission) is
  reported in the toast, others still proceed; nothing is hard-unlinked. If `trashItem`
  rejects, surface the OS error verbatim.
- Archive/Restore: `exclusion.db` write failure → error toast, tile state unchanged.
- Archived view with a game whose cache is gone: show a minimal placeholder tile (name =
  appid) that can still be Deleted/Restored.

## Testing

- `app/parser/gameManage.test.js` (`node:test`, injected fs/roots/trash):
  `findSaveFolders` matches only existing `<root>\<appid>`; `planDelete` lists save
  folders + cache files; `deleteGameData` calls trash per save folder, `rm` per cache
  file, and aggregates errors without throwing.
- `blacklist.remove` round-trip (add → get contains → remove → get omits).
- Manual E2E via `apply-to-install.ps1`: archive a game (tile leaves), open Archived
  view, restore it (returns), archive again, delete forever on a **test appid**
  (confirm dialog lists the right folder, folder lands in Recycle Bin, tile gone).

## Rollout

Single implementation plan; ships to the fork, verified on the live install via
apply-to-install. `apply-to-install.ps1` overlay list gains `app/parser/gameManage.js`,
`app/ui/archive.*`, and the edited `blacklist.js`/`app.js`/`ipc.js`/`view/app.html`.
