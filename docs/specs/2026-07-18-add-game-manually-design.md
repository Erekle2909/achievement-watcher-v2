# "+ Add game" — manually add a game to the library, no launch/unlock needed

**Date:** 2026-07-18
**Feature:** A **"+ Add game"** button that lets the user point at a downloaded game's install
folder (or .exe), auto-detects its Steam App ID, and makes the game appear in the AW library
at **0%** immediately — without launching it or unlocking any achievement.

## Problem

AW only shows a game once a *tracking record* for its App ID exists — normally created by the
game's emulator the first time it runs. So a freshly-downloaded game is invisible until the
user plays it (and some cracks only write on the first unlock, which can take ages). The user
wants to add a game on demand from its install path.

## Goal

- One button → pick folder or .exe → game appears at 0% instantly.
- Auto-detect the App ID from the game's own files; graceful manual fallback.
- Reuse AW's existing discovery/enrich pipeline — don't reinvent metadata fetching.
- Surface the Smart Goldberg DLL badge immediately, so the user knows if a fork swap is needed.

## Non-goals (YAGNI)

- No bulk "scan my whole games drive" in v1 (single-game add first; a folder-sweep can follow).
- No new metadata source — AW already fetches schema keylessly via `steam-user`.
- No Georgian strings invented here (English v1; KA later from the founder).

## How a game appears (grounded in code)

`achievements.makeList` → `discover()` aggregates App IDs from several sources; the relevant one
is **`watchdog.scan()`** (`app/parser/watchdog.js:13`), which returns every App ID that has a
data-cache file at **`%APPDATA%\Achievement Watcher\steam_cache\data\<appid>.db`**. Also
`steam.scan()` discovers App IDs from emulator save folders
(`Goldberg SteamEmu Saves\<appid>`, `GSE Saves\<appid>`, …, `steam.js:68-79`). Either makes a
game show; with `hideZero=false` (already the user's config) a 0-unlock game renders at 0%.

**Chosen mechanism: create an empty emulator-save stub** —
`%APPDATA%\<emuPath>\<appid>\achievements.json` = `{}` — where `<emuPath>` is chosen by
detecting the DLL type in the game folder (GSE → `GSE Saves`, else `Goldberg SteamEmu Saves`).
Rationale: it runs AW's *normal* pipeline (discover → enrich → cache), so schema fetch and the
`steam_cache` files are written by AW itself in the correct format (no hand-crafting AW's
internal `.db`), and the stub sits where a Goldberg game will actually write, so live tracking
"just works" once the user plays. AW merges by App ID, so a game that later writes to a
different emu path still reconciles.

## Architecture — units

**1. `app/parser/addGame.js`** *(new, pure/testable, Node built-ins + injected fs)*
- `extractAppidFromUrl(url)` → App ID from a `store.steampowered.com/app/<id>` URL (or null).
- `detectAppid(folder, {fsx, glob})` → search the folder (and one/two levels down) for, in order:
  `steam_settings/steam_appid.txt`, `steam_appid.txt`, `steam_settings/configs.app.ini`
  (`AppId=`), then a numeric folder name. Returns the first App ID found, or null.
- `detectEmu(folder, {fsx})` → `'gse' | 'goldberg'` by inspecting the bundled `steam_api(64).dll`
  ProductName/InternalName if resolvable (GSE Client → 'gse'); default `'goldberg'`.
- `planAddGame(folder, {fsx})` → `{ appid, name, emuPath, gameExe }` (name = folder basename
  until schema loads; gameExe = largest/most-likely .exe for the DLL registry).
- `createStub(appid, emuPath, appDataPath, {fsx})` → write `<appDataPath>\<emuPath>\<appid>\
  achievements.json` = `{}` if absent; returns `{created, path, alreadyPresent}`.

**2. `app/electron/ipc.js`** *(edit)*
- `pick-game-path` → `dialog.showOpenDialog` (properties: openFile+openDirectory; filter *.exe);
  returns the chosen path (and whether it's a file → use `path.dirname`).
- `add-game` `(folder|null, manualAppid?)` → run `planAddGame`; if no App ID and no manual one,
  return `{needAppid:true}`; else `createStub` + register in the Smart Goldberg registry
  (`game-registry.json`, `discoveredVia:'manual-add'`, installFolder, gameExe) so the DLL badge
  works; return `{ok, appid, name, alreadyPresent}`.

**3. `app/ui/addGame.js` + `app/ui/addGame.css`** *(new)*
- A **"+ Add game"** control in the library header (`#sort-box`, beside "Archived").
- Click → `pick-game-path`; on a path → `add-game`. If `needAppid`, show a small prompt
  (text input: App ID or Steam URL) → `add-game` with the resolved App ID. On `ok`, toast
  "Added <name>" and refresh the library (`location.reload()`); on `alreadyPresent`, toast
  "Already in your library".

**4. `app/view/app.html`** *(edit)* — the `+ Add game` button in the header; include `addGame.*`.

**5. `scripts/apply-to-install.ps1`** *(edit)* — overlay the new/edited files.

## Data flow

pick folder/exe → `planAddGame` (detect App ID + emu + exe) → [confirm / manual-App-ID prompt]
→ `createStub` (empty `achievements.json`) + register in DLL registry → `location.reload()`
→ `discover()` sees the stub → schema fetched keylessly → **game renders at 0%** (+ DLL badge
if the crack isn't optimal). Playing later writes the real save → normal live tracking.

## Error handling

- No App ID detected → `{needAppid:true}` → prompt for ID / Steam URL (`extractAppidFromUrl`).
- Already present (stub or real save or data-cache exists) → `alreadyPresent:true`, no duplicate.
- Bad/empty folder (no exe, no App ID) → clear "couldn't find a game here" toast.
- Schema fetch offline/rate-limited → stub still created; tile shows App ID as name until the
  next scan fills it (graceful, non-blocking).
- All fs writes wrapped; a failure toasts the OS error, creates nothing half-way.

## Testing

- `app/parser/addGame.test.js` (`node:test`, injected fs + fixtures):
  `extractAppidFromUrl` (valid/invalid), `detectAppid` (steam_appid.txt / nested / configs.app.ini
  / numeric-folder / none), `createStub` (writes `{}` at the right path, idempotent when present).
- Manual E2E via `apply-to-install` + CDP: call `add-game` for a real game folder (e.g. a GoT
  install path) → assert the stub `achievements.json` is created and, after reload, the tile
  appears at 0%; adding again → `alreadyPresent`.

## Rollout

Single plan; ships to the fork, verified live on the install via apply-to-install + CDP.
