'use strict';

const fs = require('fs').promises;
const path = require('path');

// The desktop app owns schema fetching. It can be finishing its write while the
// first game event is arriving, or may be offline and never produce a file.
module.exports = async function readSchema(source, id, lang, onMissing, timeout = 8000) {
  const file = path.join(process.env.APPDATA, 'Achievement Watcher', source + '_cache', 'schema', lang, id + '.db');
  const deadline = Date.now() + timeout;
  let requested = false;
  do {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'EBUSY' && !(error instanceof SyntaxError)) throw error;
      if (!requested && onMissing) {
        requested = true;
        onMissing();
      }
    }
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise(resolve => setTimeout(resolve, Math.min(125, remaining)));
  } while (true);
  throw new Error('Timed out waiting for ' + source + ' achievement schema for ' + id + ' (' + lang + ')');
};
