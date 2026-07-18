const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { Bank } = require('../bank.js');

async function tmpBank(entries = []) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-'));
  const file = path.join(dir, 'dll-bank.json');
  await fs.writeFile(file, JSON.stringify({
    active: entries[0]?.id || null,
    dlls: entries,
    known_good_hashes: [],
    known_crack_hashes: [],
  }, null, 2));
  return { dir, file };
}

test('Bank loads from an existing file', async () => {
  const { file } = await tmpBank([{
    id: 'test-1', label: 'Test', bundled: true, local_path: 'test/',
    sha256_api: 'a'.repeat(64), sha256_steamclient: 'b'.repeat(64),
  }]);
  const bank = await Bank.load(file);
  assert.strictEqual(bank.active().id, 'test-1');
});

test('Bank.findByHash returns matching entry', async () => {
  const { file } = await tmpBank([
    { id: 'a', sha256_api: 'a'.repeat(64), sha256_steamclient: 'b'.repeat(64) },
    { id: 'b', sha256_api: 'c'.repeat(64), sha256_steamclient: 'd'.repeat(64) },
  ]);
  const bank = await Bank.load(file);
  assert.strictEqual(bank.findByHash('c'.repeat(64))?.id, 'b');
  assert.strictEqual(bank.findByHash('z'.repeat(64)), null);
});

test('Bank creates default file when missing', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-'));
  const file = path.join(dir, 'dll-bank.json');
  const bank = await Bank.load(file);
  assert.deepStrictEqual(bank.all(), []);
  const raw = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.ok(Array.isArray(raw.dlls));
});

test('Bank.setActive updates active and persists', async () => {
  const { file } = await tmpBank([
    { id: 'a' }, { id: 'b' }
  ]);
  const bank = await Bank.load(file);
  await bank.setActive('b');
  assert.strictEqual(bank.active().id, 'b');
  const reloaded = await Bank.load(file);
  assert.strictEqual(reloaded.active().id, 'b');
});

test('Bank.addDownloaded appends and saves', async () => {
  const { file } = await tmpBank([{ id: 'bundled' }]);
  const bank = await Bank.load(file);
  await bank.addDownloaded({
    id: 'gbe-fork-latest',
    label: 'newer',
    local_path: 'downloaded/',
    sha256_api: 'f'.repeat(64),
    sha256_steamclient: 'e'.repeat(64),
  });
  assert.strictEqual(bank.all().length, 2);
});
