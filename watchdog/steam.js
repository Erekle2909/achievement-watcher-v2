'use strict';

const path = require('path');
const urlParser = require('url');
const fs = require('fs');
const request = require('request-zero');
const steamLang = require('./steam.json');
const readSchema = require('./schemaCache.js');

module.exports.loadSteamData = async (appID, lang, key, binary = null, onMissing) => {
  if (!steamLang.some(language => language.api === lang)) throw new Error('Unsupported API language code');
  return readSchema('steam', appID, lang, onMissing);
};

module.exports.fetchIcon = async (url, appID) => {
  try {
    const cache = path.join(process.env['APPDATA'], `Achievement Watcher/steam_cache/icon/${appID}`);

    const filename = path.parse(urlParser.parse(url).pathname).base;

    let filePath = path.join(cache, filename);

    if (fs.existsSync(filePath)) {
      return filePath;
    } else {
      return (await request.download(url, cache)).path;
    }
  } catch (err) {
    return url;
  }
};
