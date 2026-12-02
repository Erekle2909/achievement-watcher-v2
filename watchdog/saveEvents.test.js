'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { SaveQueue, parseSave, watchSaves } = require('./saveEvents');
const readSchema = require('./schemaCache');
const monitor = require('./monitor');

async function temp(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'aw-watch-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  return root;
}

test('a delayed delivery cannot duplicate or rewind a newer game save', async () => {
  const queue = new SaveQueue();
  const writes = [];
  let resume, started;
  const gate = new Promise(resolve => { resume = resolve; });
  const entered = new Promise(resolve => { started = resolve; });
  const first = queue.enqueue('steam/1', 'save', async () => {
    started();
    await gate;
    writes.push('first');
  });
  await entered;
  const next = queue.enqueue('steam/1', 'save', async () => writes.push('old pending snapshot'));
  const last = queue.enqueue('steam/1', 'save', async () => writes.push('latest'));
  await queue.enqueue('steam/2', 'save', async () => writes.push('other game'));
  resume();
  await Promise.all([first, next, last]);
  assert.deepEqual(writes, ['other game', 'first', 'latest']);
  assert.equal(queue.games.size, 0);
});

test('coalesced directory event reconciles changed sibling saves', async t => {
  const root = await temp(t);
  let dispatch;
  const processed = [];
  watchSaves((dir, opts, cb) => { dispatch = cb; }, root, { recursive: true, file: ['achievements.json'] }, 600,
    async name => processed.push(path.relative(root, name)), error => assert.fail(error));
  for (const id of ['100','101','102']) {
    await fs.mkdir(path.join(root, id));
    await fs.writeFile(path.join(root, id, 'achievements.json'), '{}');
  }
  await dispatch('update', path.join(root, '100'));
  assert.equal(processed.length, 3);
  assert.equal(new Set(processed).size, 3);
});

test('first save survives creation of the emulator root after watchdog startup', { timeout: 8000 }, async t => {
  const root = path.join(await temp(t), 'new-emulator-root');
  const received = new Set();
  const errors = [];
  const listener = watchSaves(require('node-watch'), root, { recursive: true, file: ['achievements.json'] }, 100,
    async file => received.add(path.resolve(file)), e => errors.push(String(e)));
  t.after(() => listener.close());
  const game = path.join(root, '101');
  const save = path.join(game, 'achievements.json');
  await fs.mkdir(game, { recursive: true });
  await fs.writeFile(save, '{}');
  for (let i = 0; i < 50 && !received.has(save); i++) await new Promise(resolve => setTimeout(resolve, 100));
  assert.ok(received.has(save), errors.join('\n') || 'First save was never reconciled');
});

test('partially written JSON recovers on retry without another watcher callback', async t => {
  const file = path.join(await temp(t), 'achievements.json');
  await fs.writeFile(file, '{');
  let attempts = 0;
  const parsed = await parseSave(async name => {
    attempts++;
    try { return await monitor.parse(name); }
    finally { if (attempts === 1) await fs.writeFile(name, JSON.stringify({ FIRST: { earned: true } })); }
  }, file);
  assert.equal(attempts, 2);
  assert.equal(parsed[0].Achieved, true);
});

test('3DM and TENOKE parse earned and locked items and the unlock timestamp', async t => {
  const root = await temp(t);
  const target = path.join(root, 'achievements.ini');
  const timestamp = 1712253396;
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(timestamp);
  await fs.writeFile(target, '[State]\nFIRST=0101\nLOCKED=0000\n[Time]\nFIRST=' + bytes.toString('hex'));
  const threeDM = await monitor.parse(target);
  assert.deepEqual(threeDM.map(x => [x.name, x.Achieved, x.UnlockTime]), [['FIRST', true, timestamp]]);
  await fs.writeFile(target, '[ACHIEVEMENTS]\n"FIRST"={unlocked=true, time=' + timestamp + '}\n"LOCKED"={unlocked=false, time=0}');
  const tenoke = await monitor.parse(target);
  assert.deepEqual(tenoke.map(x => [x.name, x.Achieved, x.UnlockTime]), [['FIRST', true, timestamp], ['LOCKED', false, 0]]);
});

test('schema polling requests once, tolerates partial JSON, and stops when unavailable', async t => {
  const root = await temp(t);
  const prior = process.env.APPDATA;
  process.env.APPDATA = root;
  t.after(() => { if (prior === undefined) delete process.env.APPDATA; else process.env.APPDATA = prior; });
  const dir = path.join(root, 'Achievement Watcher', 'steam_cache', 'schema', 'english');
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, '42.db');
  await fs.writeFile(file, '{');
  let requests = 0;
  const pending = readSchema('steam', '42', 'english', () => { requests++; }, 1500);
  await new Promise(resolve => setTimeout(resolve, 200));
  await fs.writeFile(file, '{"appid":"42"}');
  assert.deepEqual(await pending, { appid: '42' });
  assert.equal(requests, 1);
  await assert.rejects(readSchema('steam', '43', 'english', () => { requests++; }, 80), /Timed out.*43/);
  assert.equal(requests, 2);
});
