'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const parse = require('./cachedSteamSchema.js');

test('cached Steam achievements stay available when artwork metadata is absent', () => {
  const game = { appid: '620', name: 'Portal 2', achievement: { total: 1, list: [{ name: 'ACH.SURVIVE_CONTAINER_RIDE' }] } };
  for (const img of [undefined, null, '', []]) {
    assert.deepEqual(parse(JSON.stringify({ ...game, img })), { ...game, img: {} });
  }
  const withArt = { ...game, img: { header: 'header.jpg' } };
  assert.deepEqual(parse('\uFEFF' + JSON.stringify(withArt)), withArt);
});
