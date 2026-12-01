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
  await fs.writeFile(REGISTRY_FILE, JSON.stringify(reg, null, 2));
}

async function isGameRunning(exeName) {
  if (!exeName) return false;
  try {
    const { stdout } = await execFileP('tasklist', ['/NH', '/FI', `IMAGENAME eq ${exeName}`]);
    return stdout.toLowerCase().includes(exeName.toLowerCase());
  } catch {
    return false;
  }
}

async function getFreeSpace(folder) {
  try {
    const drive = path.parse(path.resolve(folder)).root.replace(/\\$/, '');
    const { stdout } = await execFileP('powershell.exe', [
      '-NoProfile', '-Command',
      `(Get-PSDrive -Name '${drive[0]}').Free`
    ]);
    return parseInt(stdout.trim(), 10) || 0;
  } catch {
    return Number.MAX_SAFE_INTEGER;
  }
}

async function scanLibrary() {
  const bank = await loadBank();
  const registry = await loadRegistry();
  const discovered = await discoverFromRegistry();

  for (const d of discovered) {
    if (!registry[d.appid]) {
      registry[d.appid] = {
        name: d.displayName || `Unknown (${d.appid})`,
        installFolder: d.installFolder,
        discoveredVia: d.discoveredVia,
        history: [],
      };
    } else {
      registry[d.appid].installFolder = d.installFolder;
      registry[d.appid].discoveredVia = d.discoveredVia;
    }
  }

  for (const [appid, g] of Object.entries(registry)) {
    const dllPath = path.join(g.installFolder || '', 'steam_api64.dll');
    const state = await classify(dllPath, bank);
    registry[appid].dllState = state;
    registry[appid].lastScan = new Date().toISOString();
    await log(`scanned ${appid} (${g.name}): verdict=${state.verdict}`);
  }

  await saveRegistry(registry);
  return registry;
}

async function swapGame(appid, opts = {}) {
  const bank = await loadBank();
  const registry = await loadRegistry();
  const game = registry[appid];
  if (!game) throw new Error(`Unknown appid ${appid}`);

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
    isGameRunning: () => isGameRunning(game.gameExe),
    getFreeSpace,
    gameName: game.name,
    crackSignature: game.dllState?.crackSignature || null,
  });

  const historyEntry = {
    ts: new Date().toISOString(),
    action: 'swap',
    from: { hash: game.dllState?.hash, matchedId: game.dllState?.matchedBankId },
    to:   { bankId: target.id },
    backup: result.ok ? result.backupPath : null,
    success: result.ok,
    error: result.ok ? null : { code: result.error.code, userMessage: result.error.userMessage },
    sidecarsBackedUp: result.ok ? result.sidecarsBackedUp : null,
  };
  game.history = game.history || [];
  game.history.push(historyEntry);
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
  const lastSwap = [...(game.history || [])].reverse().find(h => h.action === 'swap' && h.success && h.backup);
  if (!lastSwap) throw new Error(`No backup to revert for ${appid}`);

  const result = await revert({
    installFolder: game.installFolder,
    backupPath: lastSwap.backup,
    isGameRunning: () => isGameRunning(game.gameExe),
    gameName: game.name,
  });
  game.history.push({
    ts: new Date().toISOString(),
    action: 'revert',
    from: { bankId: lastSwap.to.bankId },
    success: result.ok,
    error: result.ok ? null : { code: result.error.code, userMessage: result.error.userMessage },
  });
  const bank = await loadBank();
  game.dllState = await classify(path.join(game.installFolder, 'steam_api64.dll'), bank);
  await saveRegistry(registry);
  return result;
}

module.exports = { scanLibrary, swapGame, revertGame, BANK_FILE, REGISTRY_FILE };
