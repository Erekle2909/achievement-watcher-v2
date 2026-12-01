const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { Bank } = require('../bank.js');
const { entryDir, readSeed, DEFAULT_BANK_DIR } = require('../bundle.js');

const BANK = path.join('C:', 'app', 'resources', 'dll-bank');
const has = (...dirs) => (file) => dirs.some((d) => file === path.join(d, 'steam_api64.dll'));

test('bundled entry resolves against the bundled bank, not a stale absolute path', () => {
  const entry = { bundled: true, bundle_dir: 'gbe-a', local_path: 'D:\\old-install\\dll-bank\\gbe-a' };
  assert.strictEqual(entryDir(entry, BANK, has(path.join(BANK, 'gbe-a'))), path.join(BANK, 'gbe-a'));
});

test('a stale absolute path is still used if the bundled copy is missing', () => {
  const entry = { bundled: true, bundle_dir: 'gbe-a', local_path: 'D:\\old\\gbe-a' };
  assert.strictEqual(entryDir(entry, BANK, has('D:\\old\\gbe-a')), 'D:\\old\\gbe-a');
});

test('relative local_path resolves against the bank dir', () => {
  assert.strictEqual(entryDir({ local_path: 'gbe-b' }, BANK, has(path.join(BANK, 'gbe-b'))), path.join(BANK, 'gbe-b'));
});

test('downloaded entry with an absolute path keeps it', () => {
  const entry = { bundled: false, local_path: 'E:\\dlls\\custom' };
  assert.strictEqual(entryDir(entry, BANK, has('E:\\dlls\\custom')), 'E:\\dlls\\custom');
});

test('no entry, no directory', () => {
  assert.strictEqual(entryDir(null, BANK), null);
});

test('the repo ships a seed whose bundled DLLs exist', async () => {
  const seed = readSeed(DEFAULT_BANK_DIR);
  assert.ok(seed && seed.dlls.length > 0);
  for (const d of seed.dlls.filter((x) => x.bundled)) {
    await fs.access(path.join(entryDir(d, DEFAULT_BANK_DIR), 'steam_api64.dll'));
  }
});

async function emptyBank() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-'));
  return Bank.load(path.join(dir, 'dll-bank.json'));
}

const seed = {
  active: 'gbe-new',
  dlls: [
    { id: 'gbe-new', bundled: true, bundle_dir: 'gbe-new', local_path: 'gbe-new', sha256_api: 'a'.repeat(64) },
    { id: 'gbe-old', bundled: true, bundle_dir: 'gbe-old', local_path: 'gbe-old', sha256_api: 'b'.repeat(64) },
  ],
  known_good_hashes: [{ sha256: 'B'.repeat(64), label: 'old' }],
};

test('mergeSeed fills an empty bank and picks the seed active entry', async () => {
  const bank = await emptyBank();
  assert.strictEqual(await bank.mergeSeed(seed), true);
  assert.strictEqual(bank.active().id, 'gbe-new');
  assert.strictEqual(bank.all().length, 2);
  assert.ok(bank.findKnownGood('b'.repeat(64)));
});

test('mergeSeed keeps the user active choice and their downloads', async () => {
  const bank = await emptyBank();
  await bank.addDownloaded({ id: 'mine', local_path: 'E:\\dlls\\mine' });
  await bank.mergeSeed(seed);
  await bank.setActive('mine');
  await bank.mergeSeed(seed);
  assert.strictEqual(bank.active().id, 'mine');
  assert.strictEqual(bank.all().length, 3);
});

test('mergeSeed is a no-op the second time', async () => {
  const bank = await emptyBank();
  await bank.mergeSeed(seed);
  assert.strictEqual(await bank.mergeSeed(seed), false);
});

test('mergeSeed ignores a missing seed', async () => {
  const bank = await emptyBank();
  assert.strictEqual(await bank.mergeSeed(null), false);
});
