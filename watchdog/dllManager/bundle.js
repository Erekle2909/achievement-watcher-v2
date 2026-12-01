'use strict';
/*
 * Where the bundled DLL bank lives, and how a bank entry maps to a folder.
 *
 * The bank ships beside the watchdog in both layouts:
 *   repo:     <repo>/watchdog/dllManager     -> <repo>/resources/dll-bank
 *   install:  <app>/watchdog/dllManager      -> <app>/resources/dll-bank
 * so it is resolved relative to this file instead of from an absolute path
 * written into the user's dll-bank.json on one particular machine.
 */
const path = require('path');
const fsSync = require('fs');

const DEFAULT_BANK_DIR = path.join(__dirname, '..', '..', 'resources', 'dll-bank');

function bundledBankDir() {
  return process.env.AW_DLL_BANK_DIR || DEFAULT_BANK_DIR;
}

function readSeed(bankDir = bundledBankDir()) {
  try {
    return JSON.parse(fsSync.readFileSync(path.join(bankDir, 'dll-bank.seed.json'), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Folder holding steam_api64.dll / steamclient64.dll for a bank entry.
 * Bundled entries resolve against the bundled bank; a stale absolute path
 * (e.g. from an older install location) is only used as a last resort.
 */
function entryDir(entry, bankDir = bundledBankDir(), exists = fsSync.existsSync) {
  if (!entry) return null;
  const candidates = [];
  if (entry.bundled && entry.bundle_dir) candidates.push(path.join(bankDir, entry.bundle_dir));
  if (entry.local_path) {
    candidates.push(path.isAbsolute(entry.local_path) ? entry.local_path : path.join(bankDir, entry.local_path));
  }
  return candidates.find((dir) => exists(path.join(dir, 'steam_api64.dll'))) || candidates[0] || null;
}

module.exports = { bundledBankDir, readSeed, entryDir, DEFAULT_BANK_DIR };
