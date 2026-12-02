'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const unzipper = require('unzipper');

const url = 'https://github.com/obsproject/obs-studio/releases/download/32.0.2/OBS-Studio-32.0.2-Windows-x64.zip';
const sha256 = '60b4510590140bd83625cc694d4ccd56b34fb499fc41d18c9558636a53ceabfa';
const required = ['bin/64bit/obs64.exe', 'bin/64bit/obs.dll', 'obs-plugins/64bit/obs-websocket.dll',
  'obs-plugins/64bit/obs-x264.dll', 'obs-plugins/64bit/win-capture.dll', 'data/obs-studio/locale/en-US.ini'];

function hasPortableObs(root) {
  return required.every(name => {
    const file = fs.statSync(path.join(root, name), { throwIfNoEntry: false });
    return file?.isFile() && file.size > 0;
  });
}

async function downloadVerified(file, response, digest) {
  if (!response.ok) throw new Error('OBS download returned HTTP ' + response.status);
  const hash = createHash('sha256');
  await pipeline(response.body, async function* hashChunks(source) {
    for await (const chunk of source) {
      hash.update(chunk);
      yield chunk;
    }
  }, fs.createWriteStream(file, { flags: 'wx' }));
  if (hash.digest('hex') !== digest) throw new Error('The OBS archive did not match its published SHA-256.');
}

async function installPortableObs(root) {
  if (hasPortableObs(root)) return;
  const parent = path.dirname(root);
  await fs.promises.mkdir(parent, { recursive: true });
  const temporary = await fs.promises.mkdtemp(path.join(parent, '.obs-download-'));
  const archive = path.join(temporary, 'obs.zip');
  const extracted = path.join(temporary, 'extracted');
  try {
    await downloadVerified(archive, await fetch(url, { signal: AbortSignal.timeout(5 * 60 * 1000) }), sha256);
    const directory = await unzipper.Open.file(archive);
    await directory.extract({ path: extracted, concurrency: 4 });
    if (!hasPortableObs(extracted)) throw new Error('The verified OBS archive did not contain the required runtime files.');
    if (hasPortableObs(root)) return;
    let backup;
    if (fs.existsSync(root)) {
      // A prior release could leave a partial extraction. Preserve its profile and all other files.
      const config = path.join(root, 'config');
      if (fs.existsSync(config)) await fs.promises.cp(config, path.join(extracted, 'config'), { recursive: true });
      backup = root + '.before-repair-' + randomUUID();
      await fs.promises.rename(root, backup);
    }
    try {
      await fs.promises.rename(extracted, root);
    } catch (error) {
      if (backup && !fs.existsSync(root)) await fs.promises.rename(backup, root);
      throw error;
    }
  } finally {
    await fs.promises.rm(temporary, { recursive: true, force: true });
  }
}

module.exports = { hasPortableObs, installPortableObs, downloadVerified };
