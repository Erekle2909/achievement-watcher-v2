const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const crypto = require('node:crypto');
const { swap, revert } = require('../swap.js');
const errors = require('../errors.js');

async function buildFakeGame({ dllBytes, sidecars = {} }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'game-'));
  await fs.writeFile(path.join(dir, 'steam_api64.dll'), dllBytes);
  for (const [name, contents] of Object.entries(sidecars)) {
    await fs.writeFile(path.join(dir, name), contents);
  }
  return dir;
}

async function buildFakeBank({ newApiBytes, newSteamclientBytes }) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-'));
  await fs.writeFile(path.join(dir, 'steam_api64.dll'), newApiBytes);
  await fs.writeFile(path.join(dir, 'steamclient64.dll'), newSteamclientBytes);
  const sha = buf => crypto.createHash('sha256').update(buf).digest('hex');
  return {
    local_path: dir,
    dllPath: path.join(dir, 'steam_api64.dll'),
    steamclientPath: path.join(dir, 'steamclient64.dll'),
    sha256_api: sha(newApiBytes),
    sha256_steamclient: sha(newSteamclientBytes),
  };
}

test('swap succeeds: backup created, DLL replaced, history returned', async () => {
  const oldBytes = Buffer.from('old-dll-content');
  const newApi = Buffer.from('new-gbe-fork-api');
  const newSc  = Buffer.from('new-gbe-fork-sc');
  const game = await buildFakeGame({ dllBytes: oldBytes });
  const bank = await buildFakeBank({ newApiBytes: newApi, newSteamclientBytes: newSc });

  const result = await swap({
    installFolder: game,
    target: bank,
    isGameRunning: () => false,
    getFreeSpace: () => 500 * 1024 * 1024,
  });

  assert.strictEqual(result.ok, true);
  const newContent = await fs.readFile(path.join(game, 'steam_api64.dll'));
  assert.ok(newContent.equals(newApi));
  const backupContent = await fs.readFile(path.join(game, result.backupPath, 'steam_api64.dll'));
  assert.ok(backupContent.equals(oldBytes));
});

test('swap returns GameRunningError when pre-flight fails', async () => {
  const game = await buildFakeGame({ dllBytes: Buffer.from('x') });
  const bank = await buildFakeBank({ newApiBytes: Buffer.from('y'), newSteamclientBytes: Buffer.from('z') });
  const result = await swap({
    installFolder: game, target: bank,
    isGameRunning: () => true, getFreeSpace: () => 9e9,
    gameName: 'TestGame',
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.error.code, 'GAME_RUNNING');
});

test('swap returns DiskFullError when free space too low', async () => {
  const game = await buildFakeGame({ dllBytes: Buffer.from('x') });
  const bank = await buildFakeBank({ newApiBytes: Buffer.from('y'), newSteamclientBytes: Buffer.from('z') });
  const result = await swap({
    installFolder: game, target: bank,
    isGameRunning: () => false, getFreeSpace: () => 10 * 1024 * 1024,
  });
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.error.code, 'DISK_FULL');
});

test('swap backs up sidecar files (RUNE)', async () => {
  const game = await buildFakeGame({
    dllBytes: Buffer.from('rune-dll'),
    sidecars: { 'steam_api64.rne': Buffer.from('rne-data'), 'steam_emu.ini': Buffer.from('[rune]') },
  });
  const bank = await buildFakeBank({ newApiBytes: Buffer.from('g'), newSteamclientBytes: Buffer.from('s') });
  const result = await swap({
    installFolder: game, target: bank,
    isGameRunning: () => false, getFreeSpace: () => 9e9,
    crackSignature: 'rune',
  });
  assert.strictEqual(result.ok, true);
  const rne = await fs.readFile(path.join(game, result.backupPath, 'steam_api64.rne'));
  assert.ok(rne.equals(Buffer.from('rne-data')));
});

test('revert restores from backup', async () => {
  const oldBytes = Buffer.from('original-dll');
  const game = await buildFakeGame({ dllBytes: oldBytes });
  const bank = await buildFakeBank({ newApiBytes: Buffer.from('new'), newSteamclientBytes: Buffer.from('sc') });
  const swapResult = await swap({
    installFolder: game, target: bank,
    isGameRunning: () => false, getFreeSpace: () => 9e9,
  });

  const revertResult = await revert({
    installFolder: game, backupPath: swapResult.backupPath,
    isGameRunning: () => false,
  });
  assert.strictEqual(revertResult.ok, true);
  const restored = await fs.readFile(path.join(game, 'steam_api64.dll'));
  assert.ok(restored.equals(oldBytes));
});
