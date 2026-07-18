# Archive & Delete Games Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Add a reversible **Archive** (hide to an Archived shelf) and a gated **Delete forever** (from the archive only; save folder → Recycle Bin) to Achievement Watcher.

**Architecture:** Archive reuses the existing `exclusion.db` hide-filter (`blacklist.js` + `achievements.makeList`); we add `blacklist.remove` for Restore. Delete's file logic lives in a new, dependency-injected `parser/gameManage.js` (unit-tested with `node:test`), invoked over IPC so the real Recycle-Bin call (`shell.trashItem`) runs in the main process. All new UI is isolated in `ui/archive.{js,css}`.

**Tech Stack:** Electron 12 + `@electron/remote`, jQuery renderer, `node:test`, Node 14 runtime (tests run on system Node ≥18). No new npm deps.

---

## File structure

- **Create** `app/parser/gameManage.js` — `EMU_ROOTS`, `findSaveFolders`, `planDelete`, `deleteGameData` (injected fs/trash; no Electron import).
- **Create** `app/parser/gameManage.test.js` — `node:test` unit tests for the above.
- **Create** `app/ui/archive.js` — renderer: hover Archive button, Archived-view toggle+render, Restore, Delete-confirm dialog.
- **Create** `app/ui/archive.css` — styles for hover button, archived grid, confirm dialog.
- **Modify** `app/parser/blacklist.js` — add `remove(appid)`.
- **Modify** `app/electron/ipc.js` — add `shell` import + `plan-delete-game` / `delete-game-forever` handlers.
- **Modify** `app/app.js` — call `archiveUI.attach()` after the list builds; rename right-click action to "Archive".
- **Modify** `app/view/app.html` — include `archive.css`/`archive.js` + add "Archived (N)" header toggle.
- **Modify** `scripts/apply-to-install.ps1` — overlay the new/edited files.

---

## Task 1: `blacklist.remove(appid)` for Restore

**Files:** Modify `app/parser/blacklist.js`; Test `app/parser/blacklist.remove.test.js`

- [ ] **Step 1: Write the failing test** — `app/parser/blacklist.remove.test.js`
```javascript
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

// blacklist.js resolves its file from userDataPath via initDebug; we point it at a tmp dir.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bl-'));
fs.mkdirSync(path.join(dir, 'logs'), { recursive: true });
fs.mkdirSync(path.join(dir, 'cfg'), { recursive: true });
const bl = require('./blacklist.js');
bl.initDebug({ isDev: true, userDataPath: dir });

test('add then remove round-trips', async () => {
  await bl.add('2215430');
  assert.ok((await bl.get()).map(String).includes('2215430'));
  await bl.remove('2215430');
  assert.ok(!(await bl.get()).map(String).includes('2215430'));
});

test('remove of an absent appid is a no-op (no throw)', async () => {
  await bl.remove('999999');
  assert.ok(Array.isArray(await bl.get()));
});
```

- [ ] **Step 2: Run to verify it fails** — `cd app/parser && node --test blacklist.remove.test.js` → FAIL (`bl.remove is not a function`). (First confirm the real `exclusion.db` path blacklist.js uses; adjust the tmp wiring if `get()` throws.)

- [ ] **Step 3: Implement `remove`** in `blacklist.js` (mirror `add`'s file read/write, filter the id out):
```javascript
module.exports.remove = async (appid) => {
  try {
    let list = await module.exports.get();
    list = list.filter((id) => String(id) !== String(appid));
    await writeList(list); // reuse whatever add() uses to persist (fs.writeFile of the exclusion file)
    debug.log(`Un-archived ${appid}`);
  } catch (err) {
    debug.error(err);
    throw err;
  }
};
```
(Match `add`'s actual persistence: read the file path + JSON shape it already uses; if `add` inlines the write, factor a small local `writeList` or inline the same `fs.writeFile`.)

- [ ] **Step 4: Run to verify pass** — `node --test blacklist.remove.test.js` → 2 pass.

- [ ] **Step 5: Commit** — `git commit -m "feat(archive): blacklist.remove for Restore"`

---

## Task 2: `gameManage.js` — delete core (TDD, injected deps)

**Files:** Create `app/parser/gameManage.js`; Test `app/parser/gameManage.test.js`

- [ ] **Step 1: Write the failing test** — `app/parser/gameManage.test.js`
```javascript
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { findSaveFolders, planDelete, deleteGameData } = require('./gameManage.js');

async function scaffold() {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'gm-'));
  const rootA = path.join(base, 'GSE Saves');
  const rootB = path.join(base, 'Goldberg SteamEmu Saves');
  await fs.mkdir(path.join(rootA, '2215430'), { recursive: true });   // exists
  await fs.mkdir(path.join(rootB, '2215430'), { recursive: true });   // exists in 2nd root
  await fs.mkdir(path.join(rootA, '480'), { recursive: true });       // other game
  const appData = path.join(base, 'AWcache');
  await fs.mkdir(path.join(appData, 'steam_cache', 'schema', 'english'), { recursive: true });
  await fs.writeFile(path.join(appData, 'steam_cache', 'schema', 'english', '2215430.db'), '{}');
  await fs.mkdir(path.join(appData, 'steam_cache', 'data'), { recursive: true });
  await fs.writeFile(path.join(appData, 'steam_cache', 'data', '2215430.db'), '{}');
  return { base, roots: [rootA, rootB], appData };
}

test('findSaveFolders returns only existing <root>/<appid>', async () => {
  const { roots } = await scaffold();
  const found = await findSaveFolders('2215430', { roots });
  assert.strictEqual(found.length, 2);
  const none = await findSaveFolders('123', { roots });
  assert.strictEqual(none.length, 0);
});

test('planDelete lists save folders + cache files', async () => {
  const { roots, appData } = await scaffold();
  const plan = await planDelete('2215430', { roots, appDataPath: appData });
  assert.strictEqual(plan.saveFolders.length, 2);
  assert.ok(plan.cacheFiles.some((f) => f.endsWith('english' + path.sep + '2215430.db')));
  assert.ok(plan.cacheFiles.some((f) => f.endsWith('data' + path.sep + '2215430.db')));
});

test('deleteGameData trashes save folders + rm cache, aggregates errors', async () => {
  const { roots, appData } = await scaffold();
  const plan = await planDelete('2215430', { roots, appDataPath: appData });
  const trashed = [];
  const res = await deleteGameData('2215430', { plan, trash: async (p) => { trashed.push(p); } });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(trashed.length, 2);                 // both save folders sent to trash
  for (const f of plan.cacheFiles) {                     // cache actually removed
    assert.ok(!(await fs.access(f).then(() => true).catch(() => false)));
  }
});

test('deleteGameData reports a failing trash without throwing', async () => {
  const { roots, appData } = await scaffold();
  const plan = await planDelete('2215430', { roots, appDataPath: appData });
  const res = await deleteGameData('2215430', { plan, trash: async () => { throw new Error('locked'); } });
  assert.strictEqual(res.ok, false);
  assert.ok(res.errors.length >= 1);
});
```

- [ ] **Step 2: Run to verify it fails** — `node --test gameManage.test.js` → FAIL (module not found).

- [ ] **Step 3: Implement** `app/parser/gameManage.js`:
```javascript
'use strict';
const path = require('path');
const fsp = require('fs/promises');

// Mirror of app/parser/steam.js:68-79 emulator save roots. Keep in sync if that list changes.
const EMU_ROOTS = [
  path.join(process.env['Public'] || '', 'Documents/Steam/CODEX'),
  path.join(process.env['Public'] || '', 'Documents/Steam/RUNE'),
  path.join(process.env['Public'] || '', 'Documents/OnlineFix'),
  path.join(process.env['Public'] || '', 'Documents/EMPRESS'),
  path.join(process.env['APPDATA'] || '', 'Goldberg SteamEmu Saves'),
  path.join(process.env['APPDATA'] || '', 'GSE Saves'),
  path.join(process.env['APPDATA'] || '', 'EMPRESS'),
  path.join(process.env['APPDATA'] || '', 'Steam/CODEX'),
  path.join(process.env['APPDATA'] || '', 'SmartSteamEmu'),
  path.join(process.env['LOCALAPPDATA'] || '', 'SKIDROW'),
];

async function isDir(p) { try { return (await fsp.stat(p)).isDirectory(); } catch { return false; } }

async function findSaveFolders(appid, { roots = EMU_ROOTS } = {}) {
  const out = [];
  for (const root of roots) {
    const candidate = path.join(root, String(appid));
    if (await isDir(candidate)) out.push(candidate);
  }
  return out;
}

async function planDelete(appid, { roots = EMU_ROOTS, appDataPath = process.env['APPDATA'] } = {}) {
  const saveFolders = await findSaveFolders(appid, { roots });
  const cacheFiles = [];
  const sc = path.join(appDataPath, 'steam_cache');
  // schema/<lang>/<appid>.db across all languages
  const schemaRoot = path.join(sc, 'schema');
  try {
    for (const lang of await fsp.readdir(schemaRoot)) {
      const f = path.join(schemaRoot, lang, `${appid}.db`);
      if (await fsp.access(f).then(() => true).catch(() => false)) cacheFiles.push(f);
    }
  } catch {}
  for (const rel of [path.join('data', `${appid}.db`)]) {
    const f = path.join(sc, rel);
    if (await fsp.access(f).then(() => true).catch(() => false)) cacheFiles.push(f);
  }
  // user/<user>/<appid>.db
  try {
    const userRoot = path.join(sc, 'user');
    for (const u of await fsp.readdir(userRoot)) {
      const f = path.join(userRoot, u, `${appid}.db`);
      if (await fsp.access(f).then(() => true).catch(() => false)) cacheFiles.push(f);
    }
  } catch {}
  const iconDir = path.join(sc, 'icon', String(appid));
  if (await isDir(iconDir)) cacheFiles.push(iconDir);
  return { appid: String(appid), saveFolders, cacheFiles };
}

// trash: async (path) => void  (real impl = electron shell.trashItem). Save folders go to
// the Recycle Bin; regenerable cache is removed outright.
async function deleteGameData(appid, { plan, trash }) {
  const errors = [];
  const trashed = [];
  const removed = [];
  for (const folder of plan.saveFolders) {
    try { await trash(folder); trashed.push(folder); }
    catch (e) { errors.push({ path: folder, error: String(e.message || e) }); }
  }
  for (const f of plan.cacheFiles) {
    try { await fsp.rm(f, { recursive: true, force: true }); removed.push(f); }
    catch (e) { errors.push({ path: f, error: String(e.message || e) }); }
  }
  return { ok: errors.length === 0, trashed, removed, errors };
}

module.exports = { EMU_ROOTS, findSaveFolders, planDelete, deleteGameData };
```

- [ ] **Step 4: Run to verify pass** — `node --test gameManage.test.js` → 4 pass.

- [ ] **Step 5: Commit** — `git commit -m "feat(archive): gameManage delete core + tests"`

---

## Task 3: IPC handlers for plan/delete

**Files:** Modify `app/electron/ipc.js`

- [ ] **Step 1: Add `shell` to the electron import** (`const { app, ipcMain, BrowserWindow, shell } = require('electron');`).

- [ ] **Step 2: Add handlers** (near the other `ipcMain.handle`s):
```javascript
const gameManage = require('../parser/gameManage.js');

ipcMain.handle('plan-delete-game', async (e, { appid }) => {
  return gameManage.planDelete(appid);
});

ipcMain.handle('delete-game-forever', async (e, { appid }) => {
  const plan = await gameManage.planDelete(appid);
  return gameManage.deleteGameData(appid, { plan, trash: (p) => shell.trashItem(p) });
});
```

- [ ] **Step 3: Verify main loads** — `cd app && node -e "require('./parser/gameManage.js'); console.log('ok')"` (syntax/require check; full Electron load verified in E2E). Confirm `../parser/gameManage.js` path is correct relative to `electron/ipc.js`.

- [ ] **Step 4: Commit** — `git commit -m "feat(archive): ipc plan-delete-game + delete-game-forever"`

---

## Task 4: Archive UI — hover button, Archived view, Restore, Delete dialog

**Files:** Create `app/ui/archive.js`, `app/ui/archive.css`; Modify `app/view/app.html`, `app/app.js`

- [ ] **Step 1: `app/ui/archive.css`** — hover Archive button on `.game-box` (absolute top-right, fade in on `.game-box:hover`), `#game-list.archived-mode` styling, `.archived-actions` (Restore / Delete forever), and a centered `.delete-confirm-modal` overlay with a text input and a disabled-until-typed destructive button. Match existing app.css variables/spacing.

- [ ] **Step 2: `app/ui/archive.js`** — expose `window.archiveUI` with:
  - `attach({ getGameList, rebuildActive, rebuildArchived })` — injects the hover Archive button into each `.game-box`, wires the header "Archived (N)" toggle, and refreshes the archived count from `blacklist.get()`.
  - `archive(appid)` → `blacklist.add(appid)`, animate tile out, update count.
  - `restore(appid)` → `blacklist.remove(appid)`, re-add to active grid.
  - `showArchived()` / `showActive()` → toggle `#game-list.archived-mode`; archived render uses `achievements.getGameFromCache(appid, source, option)` per archived id (placeholder tile if cache missing).
  - `confirmDelete(appid, name)` → `ipcRenderer.invoke('plan-delete-game',{appid})`, render the modal listing `plan.saveFolders`, enable the button only when the typed value === name, on confirm `ipcRenderer.invoke('delete-game-forever',{appid})` then `blacklist.remove(appid)`, drop tile, toast the trashed paths + any errors.
  Requires `blacklist` and `achievements` (already required in app.js — pass them in via `attach` to avoid duplicate requires).

- [ ] **Step 3: `app/view/app.html`** — add `<link rel="stylesheet" href="../ui/archive.css">` and `<script src="../ui/archive.js"></script>` beside the existing dll-* includes; add an `Archived (0)` toggle button to the library header (near the view/sort controls).

- [ ] **Step 4: `app/app.js`** — after the game list is built (where `#game-list .game-box` handlers are wired, ~line 369), call `window.archiveUI.attach({ getGameList: () => gameList, rebuildActive, rebuildArchived })`; rename the right-click `data-contextMenu0` action to read "Archive" (label only; still calls the same add).

- [ ] **Step 5: Commit** — `git commit -m "feat(archive): renderer UI (hover archive, archived view, restore, delete dialog)"`

---

## Task 5: Wire into apply-to-install + E2E verify

**Files:** Modify `scripts/apply-to-install.ps1`

- [ ] **Step 1: Add overlays** for `app/parser/gameManage.js`, `app/parser/blacklist.js`, `app/parser/achievements.js` (already there), `app/electron/ipc.js`, `app/ui/archive.css`, `app/ui/archive.js`, `app/app.js`, `app/view/app.html` in the reliability/Smart-Goldberg overlay section.

- [ ] **Step 2: Apply + relaunch** — run `apply-to-install.ps1`, relaunch AW.

- [ ] **Step 3: Manual E2E** —
  - Archive a real game (e.g. Samson) → tile animates out; "Archived (1)".
  - Open Archived view → Samson shown with Restore / Delete forever.
  - Restore → returns to active grid.
  - Archive again → Delete forever → dialog lists the exact `GSE Saves`/`Goldberg` folder(s); type the name → confirm → folder is in the Recycle Bin, cache `.db` gone, tile gone, toast correct.
  - Confirm a live `dll-scan` + normal library still work (no regression).

- [ ] **Step 4: Commit** — `git commit -m "feat(archive): wire into apply-to-install + verified E2E"`

---

## Self-review

- **Spec coverage:** Archive (T4 hover+right-click, reuse exclusion.db), Archived view+Restore (T1 remove, T4 render), Delete-forever→Recycle Bin (T2 core, T3 ipc, T4 dialog), safety type-to-confirm + exact paths (T4), tests (T1/T2), apply-to-install + E2E (T5). All spec sections mapped.
- **Placeholders:** T4 UI steps describe behavior + interfaces rather than full CSS/JS listings — deliberate (UI is iterative + visually verified); the testable core (T1–T2) and IPC (T3) have complete code.
- **Type consistency:** `planDelete → {appid, saveFolders, cacheFiles}` consumed unchanged by `deleteGameData({plan,trash})` and the two IPC handlers; `blacklist.add/get/remove` used consistently; `archiveUI.attach/archive/restore/confirmDelete` names stable across T4/app.js.
