const test = require('node:test');
const assert = require('node:assert/strict');
const notificationQueue = require('./notificationQueue');

for (const reason of ['missing achievement', 'cache unavailable']) {
  test('notification queue recovers after ' + reason, async () => {
    const shown = [], errors = [];
    const queue = notificationQueue(async (event) => {
      if (event === 0) throw Error(reason);
      shown.push(event);
    }, err => errors.push(err.message));
    await Promise.all(Array.from({length:101}, (_, i) => queue.push(i)));
    assert.deepEqual(shown, [1]);
    for (let i = 0; i < 100; i++) await queue.dismiss();
    assert.deepEqual(shown, Array.from({length:100}, (_, i) => i+1));
    assert.deepEqual(errors, [reason]);
    assert.equal(queue.busy, false);
  });
}
