'use strict';

const path = require('path');
const fs = require('fs');

const cache = path.join(process.env['APPDATA'], 'Achievement Watcher');

module.exports.load = (appID, source = 'steam') => {
  try {
    let cacheRoot = path.join(cache, `${source}_cache`, 'data');
    const entries = JSON.parse(fs.readFileSync(path.join(cacheRoot, `${appID}.db`), 'utf8'));
    return Array.isArray(entries) ? entries : [];
  } catch (err) {
    return [];
  }
};

module.exports.save = (appID, source = 'steam', achievements) => {
  let cacheRoot = path.join(cache, `${source}_cache`, 'data');
  fs.mkdirSync(cacheRoot, { recursive: true });
  const target = path.join(cacheRoot, `${appID}.db`);
  const pending = target + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(pending, JSON.stringify(achievements), 'utf8');
    fs.renameSync(pending, target);
  } finally {
    if (fs.existsSync(pending)) fs.unlinkSync(pending);
  }
};
