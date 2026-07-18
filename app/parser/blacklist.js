'use strict';

const path = require('path');
const request = require('request-zero');
const fs = require('fs');

let debug;
let exclusionFile;
module.exports.initDebug = ({ isDev, userDataPath }) => {
  exclusionFile = path.join(userDataPath, 'cfg/exclusion.db');
  debug = new (require('@xan105/log'))({
    console: isDev || false,
    file: path.join(userDataPath, 'logs/blacklist.log'),
  });
};

module.exports.get = async () => {
  const url = 'https://api.xan105.com/steam/getBogusList';
  //TODO: replace this url with the full apilist of dlc/music/demo/etc

  let exclude = [
    480, //Space War
    753, //Steam Config
    250820, //SteamVR
    228980, //Steamworks Common Redistributables
  ];

  try {
    let srvExclusion = (await request.getJson(url)).data;
    debug.log('blacklist from srv:');
    debug.log(srvExclusion);
    exclude = [...new Set([...exclude, ...srvExclusion])];
  } catch (err) {
    //Do nothing
  }

  try {
    let userExclusion = JSON.parse(fs.readFileSync(exclusionFile, 'utf8'));
    exclude = [...new Set([...exclude, ...userExclusion])];
  } catch (err) {
    //Do nothing
  }

  return exclude;
};

module.exports.reset = async () => {
  fs.mkdirSync(path.dirname(exclusionFile), { recursive: true });
  fs.writeFileSync(exclusionFile, JSON.stringify([], null, 2), 'utf8');
};

module.exports.add = async (appid) => {
  try {
    debug.log(`Blacklisting ${appid} ...`);

    let userExclusion;

    try {
      userExclusion = JSON.parse(fs.readFileSync(exclusionFile, 'utf8'));
    } catch (e) {
      userExclusion = [];
    }

    if (!userExclusion.includes(appid)) {
      userExclusion.push(appid);
      fs.mkdirSync(path.dirname(exclusionFile), { recursive: true });
      fs.writeFileSync(exclusionFile, JSON.stringify(userExclusion, null, 2), 'utf8');
      debug.log('Done.');
    } else {
      debug.log('Already blacklisted.');
    }
  } catch (err) {
    throw err;
  }
};

// Restore an archived game: drop it from the USER exclusion file only (never the
// hardcoded/server system bogus-list that get() merges in).
module.exports.remove = async (appid) => {
  try {
    let userExclusion;
    try {
      userExclusion = JSON.parse(fs.readFileSync(exclusionFile, 'utf8'));
    } catch (e) {
      userExclusion = [];
    }
    const next = userExclusion.filter((id) => String(id) !== String(appid));
    if (next.length !== userExclusion.length) {
      fs.mkdirSync(path.dirname(exclusionFile), { recursive: true });
      fs.writeFileSync(exclusionFile, JSON.stringify(next, null, 2), 'utf8');
      debug.log(`Un-archived ${appid}`);
    }
  } catch (err) {
    throw err;
  }
};

// The user-archived appids ONLY (what the Archived view lists) -- excludes the system
// bogus-list (Spacewar 480, Steamworks redists, etc.) that get() folds in.
module.exports.getUserExclusion = async () => {
  try {
    return JSON.parse(fs.readFileSync(exclusionFile, 'utf8'));
  } catch (e) {
    return [];
  }
};
