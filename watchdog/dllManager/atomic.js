'use strict';
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

// Write beside the destination so the final rename stays on the same volume.
async function writeJson(file, value) {
  const temporary = path.join(path.dirname(file), '.' + path.basename(file) + '.' + crypto.randomBytes(12).toString('hex') + '.tmp');
  const handle = await fs.open(temporary, 'wx');
  try {
    try {
      await handle.writeFile(JSON.stringify(value, null, 2));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true });
  }
}
module.exports = { writeJson };
