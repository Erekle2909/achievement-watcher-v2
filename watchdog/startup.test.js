'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const getStartApps = require('get-startapps');

// Exercise the real daemon bootstrap, substituting its OS hooks so the test
// never registers a shortcut, opens a named pipe, or reads a user's saves.
for (const [label, toast, appID] of [
  ['desktop ID', true, undefined],
  ['toast disabled', false, undefined],
  ['legacy UWP override', true, 'Microsoft.XboxApp_8wekyb3d8bbwe!Microsoft.XboxApp'],
]) {
  test('watchdog starts watching with ' + label, { timeout: 2500 }, async () => {
    const ready = Promise.withResolvers();
    let configured = 0;
    const quiet = { log() {}, warn() {}, error() {} };
    const options = { general: {}, overlay: { hotkey: 'Ctrl+Shift+O' }, souvenir_video: { video: '0' },
      notification_advanced: { appID }, notification_transport: { toast } };
    const deps = {
      path,
      'get-startapps': getStartApps,
      fs: { mkdirSync() {} },
      net: { createServer: () => ({ listen() {} }) },
      'single-instance': class { async lock() {} unlock() {} },
      'node-watch': () => { configured++; return new EventEmitter(); },
      './util/log.js': { ...quiet, log(message) { if (message === 'Waiting for achievements...') ready.resolve(); },
        error(error) { ready.reject(error); } },
      './saveEvents.js': { SaveQueue: class {} },
      './overlayHotkey.js': { OverlayHotkey: class { register() {} } },
      './settings.js': { load: async () => options },
      './monitor.js': { getFolders: async () => [] },
      './websocket.js': () => {},
      './util/priority.js': { set: async () => {} },
      './obsHandler.js': { enableObs: async () => {}, startObs: async () => {}, setRecordPath: async () => {}, setRecordResolution: async () => {} },
      './native/toast.js': { isWinRTAvailable: () => true },
      './playtime/monitor.js': { init: async () => new EventEmitter() },
    };
    const context = { module: { exports: {} }, __dirname, console: quiet,
      process: { env: { APPDATA: __dirname }, on() {}, once() {}, exit(code) { ready.reject(new Error('startup exited ' + code)); } },
      require: id => deps[id] || {} };
    const file = path.join(__dirname, 'watchdog.js');
    new vm.Script(fs.readFileSync(file, 'utf8'), { filename: file }).runInNewContext(context);
    await ready.promise;
    assert.equal(configured, 1);
  });
}
