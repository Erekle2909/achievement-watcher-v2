'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { confirmDownload, offerRemoval } = require('./obsConsent.js');

// A fake @electron/remote that answers dialogs with the given button index.
function fakeRemote(answer) {
  const asked = [];
  return {
    asked,
    getCurrentWindow: () => null,
    dialog: {
      showMessageBoxSync: (_win, opts) => {
        asked.push(opts);
        return answer;
      },
    },
  };
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'aw-obs-'));
const fakeObs = (dir) => {
  fs.mkdirSync(path.join(dir, 'bin', '64bit'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'bin', '64bit', 'obs64.exe'), '');
};

test('video souvenir off: no dialog', () => {
  const r = fakeRemote(1);
  assert.strictEqual(confirmDownload({ video: '0' }, r, tmp()), true);
  assert.strictEqual(r.asked.length, 0);
});

test('turning it on asks first, with Cancel as the default button', () => {
  const r = fakeRemote(0);
  const cfg = { video: '1', obsConsent: false };
  assert.strictEqual(confirmDownload(cfg, r, path.join(tmp(), 'obs')), false);
  assert.strictEqual(r.asked.length, 1);
  assert.strictEqual(r.asked[0].defaultId, 0);
  assert.strictEqual(r.asked[0].cancelId, 0);
  assert.match(r.asked[0].buttons[0], /Cancel/);
  assert.match(r.asked[0].detail, /184 MB/);
});

test('cancel turns video souvenir back off and records no consent', () => {
  const cfg = { video: '2', obsConsent: false };
  confirmDownload(cfg, fakeRemote(0), path.join(tmp(), 'obs'));
  assert.deepStrictEqual(cfg, { video: '0', obsConsent: false });
});

test('accepting records consent and keeps the choice', () => {
  const cfg = { video: '1', obsConsent: false };
  assert.strictEqual(confirmDownload(cfg, fakeRemote(1), path.join(tmp(), 'obs')), true);
  assert.deepStrictEqual(cfg, { video: '1', obsConsent: true });
});

test('no second question once consent was given or OBS is already there', () => {
  const r = fakeRemote(0);
  confirmDownload({ video: '1', obsConsent: true }, r, path.join(tmp(), 'obs'));
  const dir = tmp();
  fakeObs(dir);
  confirmDownload({ video: '1', obsConsent: false }, r, dir);
  assert.strictEqual(r.asked.length, 0);
});

test('turning it off offers removal (Keep by default) and deletes on Delete', () => {
  const dir = tmp();
  fakeObs(dir);
  const keep = fakeRemote(0);
  assert.strictEqual(offerRemoval('1', { video: '0', obsConsent: true }, keep, dir, { stop: () => {} }), false);
  assert.strictEqual(keep.asked[0].defaultId, 0);
  assert.ok(fs.existsSync(dir));

  const cfg = { video: '0', obsConsent: true };
  assert.strictEqual(offerRemoval('1', cfg, fakeRemote(1), dir, { stop: () => {} }), true);
  assert.ok(!fs.existsSync(dir));
  assert.strictEqual(cfg.obsConsent, false);
});

test('no removal question when nothing changed or nothing was downloaded', () => {
  const r = fakeRemote(1);
  const dir = tmp();
  fakeObs(dir);
  offerRemoval('0', { video: '0' }, r, dir); // was already off
  offerRemoval('1', { video: '1' }, r, dir); // still on
  offerRemoval('1', { video: '0' }, r, path.join(dir, 'missing'));
  assert.strictEqual(r.asked.length, 0);
});
