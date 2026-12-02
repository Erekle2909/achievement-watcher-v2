'use strict';
const path = require('path');
const fs = require('fs/promises');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileP = promisify(execFile);

const { Bank } = require('./bank.js');
const { classify } = require('./detect.js');
const { discoverFromRegistry } = require('./discover.js');
const { swap, revert } = require('./swap.js');
const { readSeed, entryDir } = require('./bundle.js');
const { writeJson } = require('./atomic');

const APPDATA_AW = path.join(process.env.APPDATA, 'Achievement Watcher');
const CFG_DIR  = path.join(APPDATA_AW, 'cfg');
const BANK_FILE     = path.join(CFG_DIR, 'dll-bank.json');
const REGISTRY_FILE = path.join(CFG_DIR, 'game-registry.json');
const LOG_FILE      = path.join(APPDATA_AW, 'logs', 'dll-manager.log');

async function log(line) {
  const stamp = new Date().toISOString();
  await fs.appendFile(LOG_FILE, `[${stamp}] ${line}\n`).catch(() => {});
}

// The user's bank plus whatever bundled DLLs this build ships with.
async function loadBank() {
  await fs.mkdir(CFG_DIR, { recursive: true });
  const bank = await Bank.load(BANK_FILE);
  await bank.mergeSeed(readSeed());
  return bank;
}

async function loadRegistry() {
  try {
    return JSON.parse(await fs.readFile(REGISTRY_FILE, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    return {};
  }
}

async function saveRegistry(reg) {
  await fs.mkdir(CFG_DIR, { recursive: true });
  await writeJson(REGISTRY_FILE, reg);
}

async function isGameRunning(game) {
  if (!path.isAbsolute(game.installFolder || '')) throw Error('Missing game installation folder.');
  const root = await fs.realpath(game.installFolder);
  const command = "Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($env:AW_CHECK_GAME_ROOT, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1 -ExpandProperty Id";
  const { stdout } = await execFileP('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    windowsHide: true, timeout: 15000, env: { ...process.env, AW_CHECK_GAME_ROOT: root + path.sep },
  });
  return /^\d+$/.test(stdout.trim());
}

async function getFreeSpace(folder) {
  if (typeof fs.statfs === 'function') {
    const { bavail, bsize } = await fs.statfs(folder);
    return bavail * bsize;
  }
  try {
    const drive = path.parse(path.resolve(folder)).root.replace(/\\$/, '');
    const { stdout } = await execFileP('powershell.exe', [
      '-NoProfile', '-Command',
      `(Get-PSDrive -Name '${drive[0]}').Free`
    ]);
    return parseInt(stdout.trim(), 10) || 0;
  } catch {
    throw Error('Could not verify available disk space.');
  }
}

async function scanLibrary(discoveryOptions) {
  const bank = await loadBank();
  const registry = await loadRegistry();
  const discovered = await discoverFromRegistry(discoveryOptions);

  for (const d of discovered) {
    if (!registry[d.appid]) {
      registry[d.appid] = {
        name: d.displayName || `Unknown (${d.appid})`,
        installFolder: d.installFolder,
        discoveredVia: d.discoveredVia,
        history: [],
      };
    } else {
      const game = registry[d.appid];
      // A recovery record belongs to the original folder, even after the user moves
      // a game or installs a second copy with the same ID.
      if (game.pending) continue;
      if (game.installFolder && game.installFolder !== d.installFolder) {
        for (const entry of game.history || []) {
          if (!entry.installFolder) entry.installFolder = game.installFolder;
        }
      }
      game.installFolder = d.installFolder;
      game.discoveredVia = d.discoveredVia;
    }
  }

  for (const [appid, g] of Object.entries(registry)) {
    if (g.pending) {
      try { await recoverGame(registry, g); }
      catch (err) { await log(`Recovery pending for ${appid}: ${err.message}`); continue; }
    }
    const dllPath = path.join(g.installFolder || '', 'steam_api64.dll');
    const state = await classify(dllPath, bank);
    registry[appid].dllState = state;
    registry[appid].canRevert = !!lastBackup(g);
    registry[appid].lastScan = new Date().toISOString();
    await log(`scanned ${appid} (${g.name}): verdict=${state.verdict}`);
  }

  await saveRegistry(registry);
  return registry;
}

async function swapGame(appid) {
  const bank = await loadBank();
  const registry = await loadRegistry();
  const game = registry[appid];
  if (!game) throw new Error(`Unknown appid ${appid}`);
  await recoverGame(registry, game);

  const active = bank.active();
  const dir = entryDir(active);
  if (!dir) throw new Error('Bank has no active DLL entry');
  const target = {
    ...active,
    dllPath:         path.join(dir, 'steam_api64.dll'),
    steamclientPath: path.join(dir, 'steamclient64.dll'),
  };

  const result = await swap({
    installFolder: game.installFolder,
    target,
    isGameRunning: () => isGameRunning(game),
    getFreeSpace,
    gameName: game.name,
    crackSignature: game.dllState?.crackSignature || null,
    beforeChange: async backup => {
      game.pending = { action: 'swap', backup, installFolder: game.installFolder };
      await saveRegistry(registry);
    },
  });

  const historyEntry = {
    ts: new Date().toISOString(),
    installFolder: game.installFolder,
    action: 'swap',
    from: { hash: game.dllState?.hash, matchedId: game.dllState?.matchedBankId },
    to:   { bankId: target.id },
    backup: result.backupPath || null,
    success: result.ok,
    error: result.ok ? null : { code: result.error.code, userMessage: result.error.userMessage },
    sidecarsBackedUp: result.ok ? result.sidecarsBackedUp : null,
  };
  game.history = game.history || [];
  game.history.push(historyEntry);
  if (!result.recoveryRequired) delete game.pending;
  game.canRevert = !!lastBackup(game) || !!game.pending;
  await saveRegistry(registry);
  await log(`swap ${appid}: ${result.ok ? 'OK' : 'FAIL=' + result.error.code}`);

  if (result.ok) {
    const rescanPath = path.join(game.installFolder, 'steam_api64.dll');
    game.dllState = await classify(rescanPath, bank);
    await saveRegistry(registry);
  }
  return result;
}

async function revertGame(appid) {
  const registry = await loadRegistry();
  const game = registry[appid];
  if (!game) throw new Error(`Unknown appid ${appid}`);
  if (game.pending) {
    await recoverGame(registry, game);
    return { ok: true };
  }
  const lastSwap = lastBackup(game);
  if (!lastSwap) throw new Error(`No backup to revert for ${appid}`);

  const result = await revert({
    installFolder: game.installFolder,
    backupPath: lastSwap.backup,
    isGameRunning: () => isGameRunning(game),
    gameName: game.name,
    beforeChange: async backup => {
      game.pending = { action: 'revert', backup, installFolder: game.installFolder };
      await saveRegistry(registry);
    },
  });
  game.history.push({
    ts: new Date().toISOString(),
    action: 'revert',
    backup: lastSwap.backup,
    installFolder: game.installFolder,
    from: { bankId: lastSwap.to.bankId },
    success: result.ok,
    error: result.ok ? null : { code: result.error.code, userMessage: result.error.userMessage },
  });
  if (result.ok) delete game.pending;
  game.canRevert = !!lastBackup(game) || !!game.pending;
  await saveRegistry(registry);
  const bank = await loadBank();
  game.dllState = await classify(path.join(game.installFolder, 'steam_api64.dll'), bank);
  await saveRegistry(registry);
  return result;
}

function lastBackup(game) {
  const stack = [];
  for (const entry of game.history || []) {
    if (!entry.success || (entry.installFolder && path.relative(entry.installFolder, game.installFolder) !== '')) continue;
    if (entry.action === 'swap' && entry.backup) stack.push(entry);
    if (entry.action === 'revert' && (!entry.backup || stack[stack.length - 1]?.backup === entry.backup)) stack.pop();
  }
  return stack[stack.length - 1];
}

async function recoverGame(registry, game) {
  const pending = game.pending;
  if (!pending) return;
  const installFolder = pending.installFolder || game.installFolder;
  const result = await revert({ installFolder, backupPath: pending.backup,
    gameName: game.name, isGameRunning: () => isGameRunning({installFolder}) });
  if (!result.ok) throw result.error;
  game.history = game.history || [];
  game.history.push({ ts: new Date().toISOString(), action: pending.action === 'revert' ? 'revert' : 'rollback',
    backup: pending.backup, installFolder, success: true });
  delete game.pending;
  game.canRevert = !!lastBackup(game);
  await saveRegistry(registry);
}

async function recoverPending() {
  const registry = await loadRegistry();
  const errors = [];
  for (const game of Object.values(registry)) {
    if (!game.pending) continue;
    try { await recoverGame(registry, game); }
    catch (error) { errors.push(error.message); }
  }
  if (errors.length) throw Error(errors.join(', '));
}

// The single-instance Electron main process owns the registry. Keep its read/modify/write
// operations ordered across games, including a rescan issued during a replacement.
let tail = Promise.resolve();
function ordered(fn) {
  return (...args) => {
    const next = tail.then(() => fn(...args));
    tail = next.catch(() => {});
    return next;
  };
}
module.exports = { scanLibrary: ordered(scanLibrary), swapGame: ordered(swapGame), revertGame: ordered(revertGame),
  recoverPending: ordered(recoverPending), BANK_FILE, REGISTRY_FILE };
