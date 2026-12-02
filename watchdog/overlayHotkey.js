'use strict';

const path = require('path');
const { spawn } = require('child_process');
const readline = require('readline');

const { parseHotkey } = require('./shortcutKeys.js');

class OverlayHotkey {
  constructor(onPress, onError, start = spawn) {
    this.onPress = onPress;
    this.onError = onError;
    this.start = start;
  }

  register(value) {
    const combo = parseHotkey(value);
    if (!combo) { this.onError('Invalid overlay shortcut: ' + value); return; }
    const id = JSON.stringify(combo);
    if (this.child && this.id === id) return;
    this.close();
    const host = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const command = 'try { Add-Type -Path $env:AW_HOTKEY_SOURCE -ErrorAction Stop; ' +
      '[OverlayShortcut]::Listen([int]$env:AW_HOTKEY_PARENT,[uint32]$env:AW_HOTKEY_MODS,[uint32]$env:AW_HOTKEY_VK,[int]$env:AW_HOTKEY_CHAR) } ' +
      'catch { [Console]::Error.WriteLine($_.Exception.GetBaseException().Message); exit 1 }';
    const child = this.start(host, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, AW_HOTKEY_SOURCE: path.join(__dirname, 'OverlayShortcut.cs'), AW_HOTKEY_PARENT: String(process.pid),
        AW_HOTKEY_MODS: String(combo.modifiers), AW_HOTKEY_VK: String(combo.virtualKey), AW_HOTKEY_CHAR: String(combo.character) },
    });
    this.id = id;
    this.child = child;
    readline.createInterface({ input: child.stdout }).on('line', line => {
      if (this.child === child && line === 'pressed') this.onPress();
    });
    readline.createInterface({ input: child.stderr }).on('line', line => this.onError('Overlay shortcut: ' + line));
    child.once('error', err => this.onError('Overlay shortcut: ' + err.message));
    child.once('close', () => { if (this.child === child) this.child = null; });
  }

  close() {
    const child = this.child;
    this.child = null;
    if (child) child.kill();
  }
}

module.exports = { OverlayHotkey, parseHotkey };
