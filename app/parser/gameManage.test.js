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
  await fs.mkdir(path.join(rootA, '2215430'), { recursive: true }); // exists
  await fs.mkdir(path.join(rootB, '2215430'), { recursive: true }); // exists in 2nd root
  await fs.mkdir(path.join(rootA, '480'), { recursive: true }); // other game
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

test('deletion requires a positive, bounded Steam App ID', async () => {
  for (const id of ['', '0', 'abc', '999999999999']) await assert.rejects(planDelete(id), /Steam App ID/);
});

test('deleteGameData trashes save folders + rm cache, aggregates errors', async () => {
  const { roots, appData } = await scaffold();
  const plan = await planDelete('2215430', { roots, appDataPath: appData });
  const trashed = [];
  const res = await deleteGameData('2215430', {
    plan,
    trash: async (p) => {
      trashed.push(p);
    },
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(trashed.length, 2);
  for (const f of plan.cacheFiles) {
    const stillThere = await fs.access(f).then(() => true).catch(() => false);
    assert.ok(!stillThere, `cache should be gone: ${f}`);
  }
});

test('deleteGameData reports a failing trash without throwing', async () => {
  const { roots, appData } = await scaffold();
  const plan = await planDelete('2215430', { roots, appDataPath: appData });
  const res = await deleteGameData('2215430', {
    plan,
    trash: async () => {
      throw new Error('locked');
    },
  });
  assert.strictEqual(res.ok, false);
  assert.ok(res.errors.length >= 1);
});
