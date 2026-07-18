const test = require('node:test');
const assert = require('node:assert');
const { DllManagerError, GameRunningError, AvQuarantineError,
        AccessDeniedError, DiskFullError, HashMismatchError,
        UnknownSwapError } = require('../errors.js');

test('GameRunningError has correct code and userMessage template', () => {
  const err = new GameRunningError({ gameName: 'Ghost of Tsushima' });
  assert.strictEqual(err.code, 'GAME_RUNNING');
  assert.match(err.userMessage, /Close \*\*Ghost of Tsushima\*\* first/);
  assert.strictEqual(err.remediation.label, 'Retry');
  assert.ok(err instanceof DllManagerError);
});

test('AvQuarantineError interpolates installFolder', () => {
  const err = new AvQuarantineError({ installFolder: 'F:\\Games\\X' });
  assert.strictEqual(err.code, 'AV_QUARANTINE');
  assert.match(err.userMessage, /Add \*\*F:\\Games\\X\*\* to Defender/);
  assert.strictEqual(err.remediation.docUrl,
    'https://learn.microsoft.com/en-us/defender-endpoint/configure-exclusions-microsoft-defender-antivirus');
});

test('AccessDeniedError is retryable', () => {
  const err = new AccessDeniedError();
  assert.strictEqual(err.code, 'ACCESS_DENIED');
  assert.strictEqual(err.remediation.label, 'Retry');
});

test('DiskFullError includes required bytes in message', () => {
  const err = new DiskFullError({ requiredBytes: 50 * 1024 * 1024 });
  assert.match(err.userMessage, /50 ?MB/);
});

test('HashMismatchError preserves backup path', () => {
  const err = new HashMismatchError({ backupPath: '.backup-goldberg-20260419' });
  assert.strictEqual(err.code, 'HASH_MISMATCH');
  assert.match(err.userMessage, /Backup preserved/);
  assert.ok(err.meta.backupPath.includes('.backup-goldberg'));
});

test('UnknownSwapError wraps the underlying cause', () => {
  const cause = new Error('ENOSPC: some low-level thing');
  const err = new UnknownSwapError({ cause });
  assert.strictEqual(err.code, 'UNKNOWN');
  assert.strictEqual(err.cause, cause);
});

test('UnknownSwapError handles null cause without throwing', () => {
  const err = new UnknownSwapError({ cause: null });
  assert.strictEqual(err.code, 'UNKNOWN');
  assert.ok(err.userMessage.includes('unknown'));
  assert.strictEqual(err.cause, null);
});

test('UnknownSwapError handles cause without message property', () => {
  const err = new UnknownSwapError({ cause: { foo: 'bar' } });
  assert.strictEqual(err.code, 'UNKNOWN');
  assert.ok(err.userMessage.length > 0);
});

test('UnknownSwapError stores cause in meta too', () => {
  const cause = new Error('boom');
  const err = new UnknownSwapError({ cause });
  assert.strictEqual(err.meta.cause, cause);
});

test('DiskFullError reports at least 1 MB for tiny or zero inputs', () => {
  const err0 = new DiskFullError({ requiredBytes: 0 });
  assert.match(err0.userMessage, /1 ?MB/);
  const errTiny = new DiskFullError({ requiredBytes: 100 });
  assert.match(errTiny.userMessage, /1 ?MB/);
});
