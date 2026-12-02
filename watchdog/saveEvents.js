'use strict';

const fs = require('fs');
const path = require('path');
const glob = require('fast-glob');

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Coalesce repeated writes to a file while its game is busy. One game has one
// cache writer, including when several watched folders refer to that game.
class SaveQueue {
  constructor() {
    this.games = new Map();
  }

  enqueue(game, file, readLatest) {
    let state = this.games.get(game);
    if (!state) {
      state = { files: new Map() };
      this.games.set(game, state);
    }
    state.files.set(file, readLatest);
    if (!state.done) {
      state.done = Promise.resolve().then(async () => {
        try {
          while (state.files.size) {
            const [next, run] = state.files.entries().next().value;
            state.files.delete(next);
            await run();
          }
        } finally {
          this.games.delete(game);
        }
      });
    }
    return state.done;
  }
}

async function parseSave(parse, file) {
  // A game may briefly truncate, lock, or replace the file as it commits.
  for (const delay of [0, 80, 160, 320, 640]) {
    if (delay) await pause(delay);
    try {
      return await parse(file);
    } catch (error) {
      if (delay === 640) throw error;
    }
  }
}

function watchSaves(watch, root, options, tick, onSave, onError) {
  const names = new Set(options.file.map(name => name.toLowerCase()));
  const matches = file => names.has(path.basename(file).toLowerCase()) && (!options.filter || options.filter.test(file));
  let since = Date.now() - 1;
  let scanning;
  let dirty = false;

  // Windows may coalesce an entire burst into one directory change. Scan the
  // watched root for recently written saves, including changes in sibling folders.
  async function reconcile() {
    dirty = true;
    if (scanning) return scanning;
    scanning = (async () => {
      while (dirty) {
        dirty = false;
        const cutoff = since;
        const started = Date.now();
        const files = await glob([...names].map(name => (options.recursive ? '**/' : '') + name), {
          cwd: root, absolute: true, onlyFiles: true, stats: true,
          followSymbolicLinks: false, caseSensitiveMatch: false, suppressErrors: true,
        });
        await Promise.all(files.filter(file => file.stats.mtimeMs >= cutoff && matches(file.path))
          .map(file => onSave(path.normalize(file.path))));
        since = started - 1; // filesystems can round write times to milliseconds
      }
    })();
    try { await scanning; } finally { scanning = null; }
  }

  const delay = Math.max(0, Math.min(1000, Number(tick) || 0));
  const attach = () => watch(root, { recursive: options.recursive, delay }, async (event, file) => {
    if (event !== 'update') return;
    try {
      if (matches(file)) return await onSave(file);
      const stat = await fs.promises.stat(file);
      if (stat.isDirectory()) await reconcile();
    } catch (error) {
      if (error.code !== 'ENOENT') onError(error);
    }
  });
  if (fs.existsSync(root)) return attach();

  // On a fresh profile the emulator often creates its root on the first unlock.
  let active;
  const waiting = setInterval(() => {
    if (!fs.existsSync(root)) return;
    try {
      active = attach();
      clearInterval(waiting);
      active.once('ready', () => reconcile().catch(onError));
    } catch (error) {
      onError(error);
    }
  }, 1500);
  waiting.unref();
  return { close() { clearInterval(waiting); if (active) active.close(); } };
}

module.exports = { SaveQueue, parseSave, watchSaves };
