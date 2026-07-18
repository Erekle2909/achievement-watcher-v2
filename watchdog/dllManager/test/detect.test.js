const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const fs = require('node:fs/promises');
const crypto = require('node:crypto');
const os = require('node:os');
const { classify } = require('../detect.js');
const { Bank } = require('../bank.js');

const FIX = path.join(__dirname, 'fixtures', 'dlls');

async function hash(p) {
  const buf = await fs.readFile(p);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function bankWithGbeFork() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bank-'));
  const file = path.join(dir, 'bank.json');
  const hashOptimal = await hash(path.join(FIX, 'optimal-gbe-fork.dll'));
  const hashOldGoldberg = await hash(path.join(FIX, 'older-goldberg.dll'));
  const hashRune = await hash(path.join(FIX, 'rune-crack.dll'));
  await fs.writeFile(file, JSON.stringify({
    active: 'gbe-fork-experimental-2025-03-20',
    dlls: [{
      id: 'gbe-fork-experimental-2025-03-20',
      sha256_api: hashOptimal,
      sha256_steamclient: 'z'.repeat(64),
    }],
    known_good_hashes: [
      { sha256: hashOldGoldberg, label: 'Goldberg 2024-05-13', family: 'goldberg' }
    ],
    known_crack_hashes: [
      { sha256: hashRune, label: 'RUNE crack 2024', family: 'rune' }
    ]
  }));
  return Bank.load(file);
}

test('optimal DLL is classified as optimal', async () => {
  const bank = await bankWithGbeFork();
  const verdict = await classify(path.join(FIX, 'optimal-gbe-fork.dll'), bank);
  assert.strictEqual(verdict.verdict, 'optimal');
  assert.strictEqual(verdict.matchedBankId, 'gbe-fork-experimental-2025-03-20');
});

test('older Goldberg is classified as older-goldberg', async () => {
  const bank = await bankWithGbeFork();
  const verdict = await classify(path.join(FIX, 'older-goldberg.dll'), bank);
  assert.strictEqual(verdict.verdict, 'older-goldberg');
  assert.strictEqual(verdict.matchedKnownGoodId?.family, 'goldberg');
});

test('RUNE DLL is classified as other-crack', async () => {
  const bank = await bankWithGbeFork();
  const verdict = await classify(path.join(FIX, 'rune-crack.dll'), bank);
  assert.strictEqual(verdict.verdict, 'other-crack');
});

test('unknown DLL is classified as unknown', async () => {
  const bank = await bankWithGbeFork();
  const verdict = await classify(path.join(FIX, 'unknown.dll'), bank);
  assert.strictEqual(verdict.verdict, 'unknown');
});

test('missing DLL path returns missing verdict', async () => {
  const bank = await bankWithGbeFork();
  const verdict = await classify(path.join(FIX, 'nonexistent.dll'), bank);
  assert.strictEqual(verdict.verdict, 'missing');
});
