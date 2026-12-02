const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const {
  extractAppidFromUrl,
  detectAppid,
  readEmuSchema,
  buildAwSchema,
  createStub,
  writeSchemaCache,
} = require('./addGame.js');

async function tmp() {
  return fs.mkdtemp(path.join(os.tmpdir(), 'ag-'));
}

test('a failed schema refresh leaves the previous complete cache available to readers', async t => {
  const profile = await tmp();
  t.after(() => fs.rm(profile, { recursive: true, force: true }));
  const previous = { name: 'Saved schema' };
  const file = await writeSchemaCache('620', 'english', previous, profile);
  const writeFile = fs.writeFile;
  t.mock.method(fs, 'writeFile', async destination => {
    await writeFile(destination, '{', 'utf8');
    throw Object.assign(new Error('Fixture disk write interrupted'), { code: 'ENOSPC' });
  });
  await assert.rejects(writeSchemaCache('620', 'english', { name: 'Replacement' }, profile), { code: 'ENOSPC' });
  assert.deepStrictEqual(JSON.parse(await fs.readFile(file, 'utf8')), previous);
  assert.deepStrictEqual(await fs.readdir(path.dirname(file)), ['620.db']);
});

test('parallel first imports create shared Windows directories in order', async t => {
  const profile = await tmp();
  t.after(() => fs.rm(profile, { recursive: true, force: true }));
  const mkdir = fs.mkdir;
  let creating = false;
  t.mock.method(fs, 'mkdir', async (directory, options) => {
    assert.equal(creating, false, 'directory creation should not overlap');
    creating = true;
    try {
      return await mkdir(directory, options);
    } finally {
      creating = false;
    }
  });
  const files = await Promise.all(['100', '101'].map(id => writeSchemaCache(id, 'english', { id }, profile)));
  assert.deepStrictEqual(await Promise.all(files.map(async file => JSON.parse(await fs.readFile(file)))), [{id:'100'}, {id:'101'}]);
});

test('extractAppidFromUrl pulls the id from a store URL', () => {
  assert.strictEqual(extractAppidFromUrl('https://store.steampowered.com/app/620/Portal_2/'), '620');
  assert.strictEqual(extractAppidFromUrl('store.steampowered.com/app/1245620'), '1245620');
  assert.strictEqual(extractAppidFromUrl('620'), '620'); // bare number accepted
  assert.strictEqual(extractAppidFromUrl('not a link'), null);
});

test('detectAppid finds steam_appid.txt in steam_settings', async () => {
  const dir = await tmp();
  await fs.mkdir(path.join(dir, 'steam_settings'), { recursive: true });
  await fs.writeFile(path.join(dir, 'steam_settings', 'steam_appid.txt'), '620\n');
  assert.strictEqual(await detectAppid(dir), '620');
});

test('detectAppid falls back to top-level steam_appid.txt', async () => {
  const dir = await tmp();
  await fs.writeFile(path.join(dir, 'steam_appid.txt'), '1245620');
  assert.strictEqual(await detectAppid(dir), '1245620');
});

test('detectAppid returns null when nothing identifies the game', async () => {
  const dir = await tmp();
  await fs.writeFile(path.join(dir, 'game.exe'), 'x');
  assert.strictEqual(await detectAppid(dir), null);
});

test('readEmuSchema parses steam_settings/achievements.json', async () => {
  const dir = await tmp();
  await fs.mkdir(path.join(dir, 'steam_settings'), { recursive: true });
  const ach = [{ name: 'ACH1', displayName: 'First', description: 'do it', hidden: 0, icon: 'a.jpg', icon_gray: 'b.jpg' }];
  await fs.writeFile(path.join(dir, 'steam_settings', 'achievements.json'), JSON.stringify(ach));
  const out = await readEmuSchema(dir);
  assert.strictEqual(out.length, 1);
  assert.strictEqual(out[0].displayName, 'First');
});

test('readEmuSchema returns null when absent', async () => {
  assert.strictEqual(await readEmuSchema(await tmp()), null);
});

test('manual import accepts a UTF-8 BOM in a large schema', async () => {
  const dir = await tmp();
  const rows = Array.from({ length: 400 }, (_, i) => ({ name: 'ACH_' + i }));
  await fs.writeFile(path.join(dir, 'achievements.json'), '\uFEFF' + JSON.stringify(rows));
  assert.deepEqual(await readEmuSchema(dir), rows);
});

test('simultaneous imports create one save stub and preserve existing progress', async () => {
  const base = await tmp();
  const results = await Promise.all(Array.from({length: 8}, () => createStub('620', 'GSE Saves', base)));
  assert.equal(results.filter(r => r.created).length, 1);
  await fs.writeFile(results[0].path, '{"A":{"earned":true}}');
  await createStub('620', 'GSE Saves', base);
  assert.equal(await fs.readFile(results[0].path, 'utf8'), '{"A":{"earned":true}}');
});

test('buildAwSchema assembles AW schema + normalizes items', () => {
  const s = buildAwSchema({
    appid: '620',
    name: 'Portal 2',
    img: { header: 'header.jpg' },
    achievements: [{ name: 'ACH1', displayName: 'First', description: 'do it', hidden: 0, icon: 'a', icon_gray: 'b' }],
  });
  assert.strictEqual(s.appid, '620');
  assert.strictEqual(s.name, 'Portal 2');
  assert.strictEqual(s.achievement.total, 1);
  assert.strictEqual(s.achievement.list[0].displayName, 'First');
  assert.strictEqual(s.achievement.list[0].default_value, 0);
  assert.strictEqual(s.achievement.list[0].icongray, 'b'); // icon_gray -> icongray
});

test('createStub writes {} and is idempotent', async () => {
  const dir = await tmp();
  const r1 = await createStub('620', 'Goldberg SteamEmu Saves', dir);
  assert.strictEqual(r1.created, true);
  const p = path.join(dir, 'Goldberg SteamEmu Saves', '620', 'achievements.json');
  assert.strictEqual(await fs.readFile(p, 'utf8'), '{}');
  const r2 = await createStub('620', 'Goldberg SteamEmu Saves', dir);
  assert.strictEqual(r2.alreadyPresent, true);
});
