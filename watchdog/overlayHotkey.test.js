'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { parseHotkey, OverlayHotkey } = require('./overlayHotkey');

test('recorder labels map to one combination with a single primary key', () => {
  assert.deepEqual(parseHotkey('Ctrl+Shift+O'), { modifiers: 6, virtualKey: 79, character: 0 });
  assert.deepEqual(parseHotkey('Cmd + Alt + F24'), { modifiers: 9, virtualKey: 135, character: 0 });
  assert.deepEqual(parseHotkey('Shift + +'), { modifiers: 4, virtualKey: 0, character: 43 });
  assert.equal(parseHotkey('Ctrl + Shift'), null);
  assert.equal(parseHotkey('Ctrl + A + B'), null);
  assert.equal(parseHotkey('...'), null);
});

test('only matching events from the current shortcut helper dispatch; replacing it closes the previous helper', () => {
  const children = [], errors = [];
  let presses = 0;
  const shortcut = new OverlayHotkey(() => presses++, error => errors.push(error), (exe, args, opts) => {
    const child = new EventEmitter();
    Object.assign(child, { stdout: new PassThrough(), stderr: new PassThrough(), opts, kill() { this.killed = true; } });
    children.push(child);
    return child;
  });
  shortcut.register('Ctrl+Shift+O');
  shortcut.register('Shift + Ctrl + O');
  assert.equal(children.length, 1);
  assert.equal(children[0].opts.windowsHide, true);
  children[0].stdout.write('ready\npressed\n');
  shortcut.register('Ctrl+F8');
  assert.equal(children[0].killed, true);
  children[0].stdout.write('pressed\n');
  children[1].stdout.write('pressed\n');
  shortcut.close();
  assert.equal(children[1].killed, true);
  assert.equal(presses, 2);
  assert.deepEqual(errors, []);
});
