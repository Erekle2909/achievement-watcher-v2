'use strict';
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const errors = require('./errors.js');

const SIDECAR_MAP = {
  rune: [/\.rne$/i, /^crs-.*\.(dll|exe)$/i, /^steam_emu\.ini$/i, /^uds_steam$/i],
  creamapi: [/^cream_api\.ini$/i, /^cream_api\.ini\.original$/i],
  ali213: [/^ali213\.ini$/i],
  codex: [/^codex\.ini$/i],
};

async function sha256(p) {
  const buf = await fs.readFile(p);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function isoStamp() {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}-${String(d.getHours()).padStart(2,'0')}${String(d.getMinutes()).padStart(2,'0')}${String(d.getSeconds()).padStart(2,'0')}`;
}

async function collectSidecars(installFolder, crackSignature) {
  const out = [];
  if (!crackSignature || !SIDECAR_MAP[crackSignature]) return out;
  const entries = await fs.readdir(installFolder).catch(() => []);
  for (const e of entries) {
    if (SIDECAR_MAP[crackSignature].some(re => re.test(e))) {
      out.push(e);
    }
  }
  return out;
}

async function copyWithRetry(src, dst, expectedHash, retries = 3) {
  let lastHash = null;
  for (let i = 0; i < retries; i++) {
    await fs.copyFile(src, dst);
    lastHash = await sha256(dst);
    if (lastHash.toLowerCase() === String(expectedHash || '').toLowerCase()) return { ok: true, hash: lastHash };
  }
  return { ok: false, hash: lastHash };
}

function classifySwapError(err, { installFolder }) {
  const msg = (err.message || '').toLowerCase();
  if (msg.includes('virus') || msg.includes('potentially unwanted software')) {
    return new errors.AvQuarantineError({ installFolder });
  }
  if (err.code === 'EACCES' || err.code === 'EPERM') {
    return new errors.AccessDeniedError();
  }
  if (err.code === 'ENOSPC') {
    return new errors.DiskFullError({ requiredBytes: 50 * 1024 * 1024 });
  }
  return new errors.UnknownSwapError({ cause: err });
}

async function swap({ installFolder, target, isGameRunning, getFreeSpace, gameName = 'this game', crackSignature = null }) {
  if (await isGameRunning()) {
    return { ok: false, error: new errors.GameRunningError({ gameName }) };
  }

  const required = 50 * 1024 * 1024;
  if ((await getFreeSpace(installFolder)) < required) {
    return { ok: false, error: new errors.DiskFullError({ requiredBytes: required }) };
  }

  const backupName = `.backup-goldberg-${isoStamp()}`;
  const backupPath = path.join(installFolder, backupName);

  try {
    await fs.mkdir(backupPath, { recursive: true });

    const currentApi = path.join(installFolder, 'steam_api64.dll');
    const currentSc  = path.join(installFolder, 'steamclient64.dll');
    await fs.copyFile(currentApi, path.join(backupPath, 'steam_api64.dll'));
    try { await fs.copyFile(currentSc, path.join(backupPath, 'steamclient64.dll')); } catch {}

    const sidecars = await collectSidecars(installFolder, crackSignature);
    for (const s of sidecars) {
      await fs.rename(path.join(installFolder, s), path.join(backupPath, s)).catch(async () => {
        await fs.copyFile(path.join(installFolder, s), path.join(backupPath, s));
        await fs.unlink(path.join(installFolder, s));
      });
    }

    const apiResult = await copyWithRetry(target.dllPath, currentApi, target.sha256_api);
    if (!apiResult.ok) {
      return { ok: false, error: new errors.HashMismatchError({ backupPath: backupName }) };
    }
    const scResult = await copyWithRetry(target.steamclientPath, currentSc, target.sha256_steamclient);
    if (!scResult.ok) {
      return { ok: false, error: new errors.HashMismatchError({ backupPath: backupName }) };
    }

    return { ok: true, backupPath: backupName, sidecarsBackedUp: sidecars };
  } catch (err) {
    return { ok: false, error: classifySwapError(err, { installFolder }) };
  }
}

async function revert({ installFolder, backupPath, isGameRunning, gameName = 'this game' }) {
  if (await isGameRunning()) {
    return { ok: false, error: new errors.GameRunningError({ gameName }) };
  }
  const fullBackup = path.join(installFolder, backupPath);
  try {
    const entries = await fs.readdir(fullBackup);
    for (const e of entries) {
      await fs.copyFile(path.join(fullBackup, e), path.join(installFolder, e));
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: new errors.UnknownSwapError({ cause: err }) };
  }
}

module.exports = { swap, revert, collectSidecars };
