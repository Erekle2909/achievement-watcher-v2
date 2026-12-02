'use strict';
// Manual "+ Add game": detect a game's Steam App ID + achievement schema from its install
// folder, so it can be seeded into the library at 0% without launching or unlocking.
// Pure Node (built-ins) so the core is unit-testable; the IPC layer wires it to Electron.
const path = require('path');
const fsp = require('fs/promises');
const { randomUUID } = require('node:crypto');

// "https://store.steampowered.com/app/620/..." | "620" -> "620"; else null.
function extractAppidFromUrl(input) {
  const s = String(input || '').trim();
  if (/^\d+$/.test(s)) return s;
  const m = s.match(/store\.steampowered\.com\/app\/(\d+)/i);
  return m ? m[1] : null;
}

async function readAppidFile(p) {
  try {
    const m = (await fsp.readFile(p, 'utf8')).match(/\d+/);
    return m ? m[0] : null;
  } catch {
    return null;
  }
}

// Find the Steam App ID from the game's own files: steam_appid.txt / steam_settings /
// configs.app.ini, one level of nesting, else a purely-numeric folder name.
async function detectAppid(folder) {
  for (const c of [path.join(folder, 'steam_settings', 'steam_appid.txt'), path.join(folder, 'steam_appid.txt')]) {
    const id = await readAppidFile(c);
    if (id) return id;
  }
  try {
    const ini = await fsp.readFile(path.join(folder, 'steam_settings', 'configs.app.ini'), 'utf8');
    const m = ini.match(/^\s*appid\s*=\s*(\d+)/im);
    if (m) return m[1];
  } catch {}
  try {
    for (const e of await fsp.readdir(folder, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const sub = path.join(folder, e.name);
      for (const c of [path.join(sub, 'steam_settings', 'steam_appid.txt'), path.join(sub, 'steam_appid.txt')]) {
        const id = await readAppidFile(c);
        if (id) return id;
      }
    }
  } catch {}
  const base = path.basename(folder);
  return /^\d+$/.test(base) ? base : null;
}

// The crack's own achievement list (steam_settings/achievements.json) -> array, or null.
async function readEmuSchema(folder) {
  const tryFile = async (p) => {
    try {
      const d = JSON.parse((await fsp.readFile(p, 'utf8')).replace(/^\uFEFF/, ''));
      return Array.isArray(d) && d.length ? d : null;
    } catch {
      return null;
    }
  };
  for (const c of [path.join(folder, 'steam_settings', 'achievements.json'), path.join(folder, 'achievements.json')]) {
    const d = await tryFile(c);
    if (d) return d;
  }
  try {
    for (const e of await fsp.readdir(folder, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const d = await tryFile(path.join(folder, e.name, 'steam_settings', 'achievements.json'));
      if (d) return d;
    }
  } catch {}
  return null;
}

// Assemble AW's schema-cache object from an emulator achievement list + fetched name/art.
function buildAwSchema({ appid, name, img, achievements }) {
  const list = (achievements || []).map((a) => ({
    name: a.name,
    default_value: 0,
    displayName: a.displayName || a.display_name || a.name,
    hidden: a.hidden ? 1 : 0,
    description: a.description || '',
    icon: a.icon || '',
    icongray: a.icongray || a.icon_gray || '',
  }));
  return {
    name: name || String(appid),
    appid: String(appid),
    binary: null,
    img: img || {},
    achievement: { total: list.length, list },
  };
}

// Parallel imports share schema and save roots. Create their directories in
// order so Windows never has competing recursive mkdir calls on new ancestors.
let directoryCreation = Promise.resolve();
function ensureImportDirectory(dir) {
  const result = directoryCreation.then(() => fsp.mkdir(dir, { recursive: true }));
  directoryCreation = result.catch(() => {});
  return result;
}

// Empty save stub so steam.scan() discovers the App ID (and live tracking works once played).
async function createStub(appid, emuPath, appDataPath) {
  const dir = path.join(appDataPath, emuPath, String(appid));
  const file = path.join(dir, 'achievements.json');
  await ensureImportDirectory(dir);
  try {
    await fsp.writeFile(file, '{}', { encoding: 'utf8', flag: 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') return { created: false, alreadyPresent: true, path: file };
    throw err;
  }
  return { created: true, alreadyPresent: false, path: file };
}

async function writeSchemaCache(appid, lang, awSchema, appDataPath) {
  const dir = path.join(appDataPath, 'steam_cache', 'schema', lang || 'english');
  await ensureImportDirectory(dir);
  const file = path.join(dir, `${appid}.db`);
  const temporary = path.join(dir, `.${appid}.${randomUUID()}.tmp`);
  try {
    await fsp.writeFile(temporary, JSON.stringify(awSchema, null, 2), { encoding: 'utf8', flag: 'wx', flush: true });
    await fsp.rename(temporary, file);
  } finally {
    await fsp.rm(temporary, { force: true });
  }
  return file;
}

// GSE Client saves to %APPDATA%\GSE Saves; classic Goldberg to Goldberg SteamEmu Saves.
async function detectEmu(folder) {
  for (const dll of ['steam_api64.dll', 'steam_api.dll']) {
    for (const p of [path.join(folder, dll), path.join(folder, 'steam_settings', dll)]) {
      try {
        const buf = await fsp.readFile(p);
        const s = buf.toString('latin1');
        return /GSE Client|G\x00S\x00E\x00 \x00C\x00l\x00i\x00e\x00n\x00t/.test(s) ? 'GSE Saves' : 'Goldberg SteamEmu Saves';
      } catch {}
    }
  }
  return 'Goldberg SteamEmu Saves';
}

async function findMainExe(folder) {
  try {
    let best = null;
    let bestSize = 0;
    for (const e of await fsp.readdir(folder, { withFileTypes: true })) {
      if (e.isFile() && e.name.toLowerCase().endsWith('.exe')) {
        const st = await fsp.stat(path.join(folder, e.name));
        if (st.size > bestSize) {
          bestSize = st.size;
          best = path.join(folder, e.name);
        }
      }
    }
    return best;
  } catch {
    return null;
  }
}

// Everything the IPC layer needs to add a game, gathered from the folder.
async function planAddGame(folder) {
  return {
    appid: await detectAppid(folder),
    achievements: await readEmuSchema(folder),
    emuPath: await detectEmu(folder),
    gameExe: await findMainExe(folder),
    name: path.basename(folder),
  };
}

module.exports = {
  extractAppidFromUrl,
  detectAppid,
  readEmuSchema,
  buildAwSchema,
  createStub,
  writeSchemaCache,
  detectEmu,
  findMainExe,
  planAddGame,
};
