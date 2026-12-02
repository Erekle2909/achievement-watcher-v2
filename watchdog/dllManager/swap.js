'use strict';
const fs = require('fs/promises');
const { constants } = require('fs');
const path = require('path');
const crypto = require('crypto');
const errors = require('./errors');
const { writeJson } = require('./atomic');

const API = 'steam_api64.dll';
const CLIENT = 'steamclient64.dll';
const manifestFile = 'aw-backup.json';
const prefix = '.backup-goldberg-';
const sidecarPatterns = {
  rune: [/\.rne$/i, /^crs-.*\.(dll|exe)$/i, /^steam_emu\.ini$/i, /^uds_steam$/i],
  creamapi: [/^cream_api\.ini(?:\.original)?$/i],
  ali213: [/^ali213\.ini$/i],
  codex: [/^codex\.ini$/i],
};

function allowedName(name) {
  return typeof name === 'string' && !/[\\/:]/.test(name) && path.basename(name) === name &&
    (name === API || name === CLIENT || Object.values(sidecarPatterns).some(patterns => patterns.some(re => re.test(name))));
}

async function collectSidecars(folder, signature) {
  const patterns = sidecarPatterns[signature];
  if (!Array.isArray(patterns)) return [];
  return (await fs.readdir(folder)).filter(name => allowedName(name) && patterns.some(re => re.test(name)));
}

async function regular(file, optional = false) {
  try {
    if (!(await fs.lstat(file)).isFile()) throw Error('Expected a regular file: ' + path.basename(file));
    return true;
  } catch (err) {
    if (optional && err.code === 'ENOENT') return false;
    throw err;
  }
}

async function hash(file) {
  return crypto.createHash('sha256').update(await fs.readFile(file)).digest('hex');
}

async function durableCopy(source, destination) {
  await fs.copyFile(source, destination, constants.COPYFILE_EXCL);
  const handle = await fs.open(destination, 'r+');
  try { await handle.sync(); } finally { await handle.close(); }
}

function asError(err, folder) {
  if (err instanceof errors.DllManagerError) return err;
  if (/virus|potentially unwanted software/i.test(err.message)) return new errors.AvQuarantineError({ installFolder: folder });
  if (['EACCES', 'EPERM'].includes(err.code)) return new errors.AccessDeniedError();
  if (err.code === 'ENOSPC') return new errors.DiskFullError({ requiredBytes: 50 * 1024 * 1024 });
  return new errors.UnknownSwapError({ cause: err });
}

async function gameDirectory(folder) {
  if (!folder || !path.isAbsolute(folder)) throw Error('Game installation folder is missing.');
  const real = await fs.realpath(folder);
  if (real === path.parse(real).root || !(await fs.stat(real)).isDirectory()) throw Error('Invalid game installation folder.');
  return real;
}

async function backupEntries(folder, backupName) {
  if (!/^\.backup-goldberg-(?:[a-zA-Z0-9]{6}|\d{8}-\d{6})$/.test(backupName)) throw Error('Invalid backup name.');
  const dir = path.join(folder, backupName);
  if (!(await fs.lstat(dir)).isDirectory()) throw Error('Invalid backup directory.');
  const manifest = path.join(dir, manifestFile);
  let entries;
  if (await regular(manifest, true)) {
    const data = JSON.parse(await fs.readFile(manifest, 'utf8'));
    if (data.version !== 1 || !Array.isArray(data.files)) throw Error('Unsupported backup manifest.');
    entries = data.files;
  } else {
    // v2.1.0 only saved files that existed. It recorded no evidence of absence.
    if (!/^\.backup-goldberg-\d{8}-\d{6}$/.test(backupName)) throw Error('Incomplete backup.');
    entries = [];
    for (const name of await fs.readdir(dir)) {
      if (!allowedName(name)) throw Error('Unrecognized legacy backup contents.');
      await regular(path.join(dir, name));
      entries.push({ name, sha256: await hash(path.join(dir, name)) });
    }
  }
  const names = new Set();
  for (const entry of entries) {
    if (!entry || !allowedName(entry.name) || names.has(entry.name.toLowerCase())) throw Error('Invalid backup entry.');
    names.add(entry.name.toLowerCase());
    if (entry.name === CLIENT && entry.sha256 === null) continue;
    const original = path.join(dir, entry.name);
    await regular(original);
    if (!/^[a-f0-9]{64}$/.test(entry.sha256) || await hash(original) !== entry.sha256) throw Error('Original backup failed verification.');
  }
  if (!names.has(API)) throw Error('Backup has no original API library.');
  return { dir, entries };
}

async function restore(folder, backupName) {
  const { dir, entries } = await backupEntries(folder, backupName);
  const failures = [];
  for (const { name, sha256 } of entries) {
    try {
      const dest = path.join(folder, name);
      const exists = await regular(dest, true);
      if (sha256 === null) {
        if (exists) await fs.unlink(dest);
      } else if (!exists || await hash(dest) !== sha256) {
        const temporary = path.join(dir, '.restore-' + crypto.randomBytes(12).toString('hex'));
        try {
          await durableCopy(path.join(dir, name), temporary);
          await fs.rename(temporary, dest);
        } finally { await fs.rm(temporary, { force: true }); }
      }
    } catch (err) { failures.push(name + ': ' + err.message); }
  }
  if (failures.length) throw Error('Recovery incomplete. ' + failures.join(', '));
}

async function swap({ installFolder, target, isGameRunning, getFreeSpace, gameName = 'this game', crackSignature = null, beforeChange = async () => {} }) {
  let backup, folder, armed = false;
  try {
    if (await isGameRunning()) throw new errors.GameRunningError({ gameName });
    folder = await gameDirectory(installFolder);
    const requiredBytes = 50 * 1024 * 1024;
    if ((await getFreeSpace(folder)) < requiredBytes) throw new errors.DiskFullError({ requiredBytes });
    const replacements = [[API, target.dllPath, target.sha256_api], [CLIENT, target.steamclientPath, target.sha256_steamclient]];
    for (const [, source, expected] of replacements) {
      await regular(source);
      if (await hash(source) !== String(expected).toLowerCase()) throw new errors.HashMismatchError({});
    }
    const sidecars = await collectSidecars(folder, crackSignature);
    backup = await fs.mkdtemp(path.join(folder, prefix));
    const files = [];
    for (const name of [API, CLIENT, ...sidecars]) {
      const live = path.join(folder, name);
      const present = await regular(live, name === CLIENT);
      const original = path.join(backup, name);
      if (present) await durableCopy(live, original);
      files.push({ name, sha256: present ? await hash(original) : null });
    }
    for (const [name, source, expected] of replacements) {
      const staged = path.join(backup, '.new-' + name);
      await durableCopy(source, staged);
      if (await hash(staged) !== expected.toLowerCase()) throw new errors.HashMismatchError({});
    }
    await writeJson(path.join(backup, manifestFile), { version: 1, files });
    await beforeChange(path.basename(backup));
    armed = true;
    for (const [name] of replacements) await fs.rename(path.join(backup, '.new-' + name), path.join(folder, name));
    for (const name of sidecars) await fs.unlink(path.join(folder, name));
    return { ok: true, backupPath: path.basename(backup), sidecarsBackedUp: sidecars };
  } catch (err) {
    if (armed) {
      try { await restore(folder, path.basename(backup)); }
      catch (failed) {
        return { ok: false, backupPath: path.basename(backup), recoveryRequired: true, error: asError(failed, folder) };
      }
    } else if (backup) {
      // This exclusive temporary directory was created above; no game file has changed.
      await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
    }
    return { ok: false, error: asError(err, installFolder) };
  }
}

async function revert({ installFolder, backupPath, isGameRunning, gameName = 'this game', beforeChange = async () => {} }) {
  try {
    if (await isGameRunning()) throw new errors.GameRunningError({ gameName });
    const folder = await gameDirectory(installFolder);
    await beforeChange(backupPath);
    await restore(folder, backupPath);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: asError(err, installFolder) };
  }
}
module.exports = { swap, revert, collectSidecars };
