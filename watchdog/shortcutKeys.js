'use strict';

const modifierKeys = new Map(Object.entries({ alt: 1, ctrl: 2, control: 2, shift: 4, win: 8, windows: 8, cmd: 8, meta: 8 }));
const namedKeys = new Map(Object.entries({
  space: 32, tab: 9, enter: 13, escape: 27, esc: 27, backspace: 8, capslock: 20,
  pageup: 33, pagedown: 34, end: 35, home: 36, arrowleft: 37, arrowup: 38, arrowright: 39, arrowdown: 40,
  insert: 45, delete: 46, pause: 19, printscreen: 44, numlock: 144, scrolllock: 145,
  audiovolumemute: 173, audiovolumedown: 174, audiovolumeup: 175, mediatracknext: 176,
  mediatrackprevious: 177, mediastop: 178, mediaplaypause: 179,
}));

function parseHotkey(value) {
  if (typeof value !== 'string') return null;
  // The settings recorder separates keys with " + ", including a literal plus.
  const keys = (value.includes(' + ') ? value.split(' + ') : value.split('+')).map(key => key.trim().toLowerCase());
  let modifiers = 0, virtualKey = 0, character = 0;
  for (const key of keys) {
    if (modifierKeys.has(key)) { modifiers |= modifierKeys.get(key); continue; }
    if (virtualKey || character) return null;
    const fn = /^f([1-9]|1[0-9]|2[0-4])$/.exec(key);
    if (fn) virtualKey = 111 + Number(fn[1]);
    else if (/^[a-z0-9]$/.test(key)) virtualKey = key.toUpperCase().charCodeAt(0);
    else if (namedKeys.has(key)) virtualKey = namedKeys.get(key);
    else if (key.length === 1) character = key.charCodeAt(0);
    else return null;
  }
  return virtualKey || character ? { modifiers, virtualKey, character } : null;
}

module.exports = { parseHotkey };
