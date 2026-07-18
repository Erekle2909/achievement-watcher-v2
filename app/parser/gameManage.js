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

async function isDir(p) {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

async function exists(p) {
  return fsp.access(p).then(() => true).catch(() => false);
}

// All existing <root>/<appid> save folders for a game across the emulator roots.
async function findSaveFolders(appid, { roots = EMU_ROOTS } = {}) {
  const out = [];
  for (const root of roots) {
    if (!root) continue;
    const candidate = path.join(root, String(appid));
    if (await isDir(candidate)) out.push(candidate);
  }
  return out;
}

// Exactly what a permanent delete would remove: save folders (-> Recycle Bin) and AW's
// own regenerable steam_cache entries (-> removed outright). Pure; feeds the confirm dialog.
async function planDelete(appid, { roots = EMU_ROOTS, appDataPath = process.env['APPDATA'] } = {}) {
  const saveFolders = await findSaveFolders(appid, { roots });
  const cacheFiles = [];
  const sc = path.join(appDataPath || '', 'steam_cache');

  // schema/<lang>/<appid>.db across every cached language
  try {
    const schemaRoot = path.join(sc, 'schema');
    for (const lang of await fsp.readdir(schemaRoot)) {
      const f = path.join(schemaRoot, lang, `${appid}.db`);
      if (await exists(f)) cacheFiles.push(f);
    }
  } catch {
    // no schema cache dir -- fine
  }

  // data/<appid>.db
  const dataFile = path.join(sc, 'data', `${appid}.db`);
  if (await exists(dataFile)) cacheFiles.push(dataFile);

  // user/<user>/<appid>.db across every user profile
  try {
    const userRoot = path.join(sc, 'user');
    for (const u of await fsp.readdir(userRoot)) {
      const f = path.join(userRoot, u, `${appid}.db`);
      if (await exists(f)) cacheFiles.push(f);
    }
  } catch {
    // no user cache dir -- fine
  }

  // icon/<appid>/ directory
  const iconDir = path.join(sc, 'icon', String(appid));
  if (await isDir(iconDir)) cacheFiles.push(iconDir);

  return { appid: String(appid), saveFolders, cacheFiles };
}

// Execute the plan. `trash(path)` sends a save folder to the OS Recycle Bin (real impl =
// electron shell.trashItem); cache is rm'd outright. Never throws -- aggregates errors so
// a single locked file doesn't abort the rest.
async function deleteGameData(appid, { plan, trash }) {
  const trashed = [];
  const removed = [];
  const errors = [];

  for (const folder of plan.saveFolders) {
    try {
      await trash(folder);
      trashed.push(folder);
    } catch (e) {
      errors.push({ path: folder, error: String((e && e.message) || e) });
    }
  }
  for (const f of plan.cacheFiles) {
    try {
      await fsp.rm(f, { recursive: true, force: true });
      removed.push(f);
    } catch (e) {
      errors.push({ path: f, error: String((e && e.message) || e) });
    }
  }
  return { ok: errors.length === 0, trashed, removed, errors };
}

module.exports = { EMU_ROOTS, findSaveFolders, planDelete, deleteGameData };
