const test = require('node:test');
const assert = require('node:assert/strict');
const renderQueue = require('./renderQueue');

test('a burst yields multiple frames, preserves order and drains', async () => {
  const frames = [], painted = [];
  let ticks = 0;
  const q = renderQueue(x => { painted.push(x); ticks += 4; }, {
    frame: cb => frames.push(cb), now: () => ticks,
  });
  for (let i = 0; i < 400; i++) q.push(i);
  const done = q.done();
  frames.shift()();
  assert.equal(painted.length, 2);
  while (frames.length) frames.shift()();
  await done;
  assert.deepEqual(painted, Array.from({ length: 400 }, (_, i) => i));
});
