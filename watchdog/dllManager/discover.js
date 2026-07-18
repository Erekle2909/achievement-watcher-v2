'use strict';

const REPACK_SOURCES = [
  { root: 'Software\\FitGirlRepacks',  pathNames: ['InstallLocation', 'InstallPath'], tag: 'fitgirl-registry' },
  { root: 'Software\\DODI Repacks',    pathNames: ['InstallPath', 'InstallLocation'], tag: 'dodi-registry' },
  { root: 'Software\\KaOsKrew',        pathNames: ['InstallLocation', 'InstallPath'], tag: 'kaoskrew-registry' },
];

async function discoverFromRegistry({ regodit } = {}) {
  if (!regodit) regodit = require('regodit');

  const results = [];
  for (const source of REPACK_SOURCES) {
    try {
      const subkeys = await regodit.promises.RegListAllSubkeys('HKCU', source.root);
      for (const appid of (subkeys || [])) {
        if (!/^\d+$/.test(appid)) continue;
        let installFolder = null;
        for (const valueName of source.pathNames) {
          installFolder = await regodit.promises.RegQueryStringValue('HKCU', `${source.root}\\${appid}`, valueName);
          if (installFolder) break;
        }
        if (installFolder) {
          const displayName = await regodit.promises.RegQueryStringValue('HKCU', `${source.root}\\${appid}`, 'DisplayName');
          results.push({ appid, installFolder, discoveredVia: source.tag, displayName });
        }
      }
    } catch (err) {
      // Registry root missing is fine
    }
  }
  return results;
}

module.exports = { discoverFromRegistry, REPACK_SOURCES };
