'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { hasPortableObs, downloadVerified } = require('./obsInstall.js');

test('an interrupted or mismatched OBS download fails verification', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aw-obs-verify-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const bytes = Buffer.from('known archive content');
  const digest = createHash('sha256').update(bytes).digest('hex');
  await downloadVerified(path.join(dir, 'valid.zip'), new Response(bytes), digest);
  assert.deepEqual(await fs.readFile(path.join(dir, 'valid.zip')), bytes);
  await assert.rejects(downloadVerified(path.join(dir, 'truncated.zip'), new Response(bytes.subarray(0, 3)), digest), /SHA-256/);
  await assert.rejects(downloadVerified(path.join(dir, 'missing.zip'), new Response(null, { status: 404 }), digest), /HTTP 404/);
  assert.equal(hasPortableObs(dir), false);
});
