const test = require('node:test');
const assert = require('node:assert');
const { discoverFromRegistry } = require('../discover.js');

function mockRegodit(tree) {
  return {
    promises: {
      RegListAllSubkeys(scope, key) {
        const full = `${scope}\\${key}`;
        const children = Object.keys(tree).filter(k => k.startsWith(full + '\\'));
        return Promise.resolve(children.map(c => c.slice(full.length + 1).split('\\')[0])
          .filter((v, i, a) => a.indexOf(v) === i));
      },
      RegQueryStringValue(scope, key, name) {
        const full = `${scope}\\${key}`;
        return Promise.resolve(tree[full]?.[name] || null);
      },
    }
  };
}

test('discoverFromRegistry finds FitGirl-repacked games', async () => {
  const fake = mockRegodit({
    'HKCU\\Software\\FitGirlRepacks': {},
    'HKCU\\Software\\FitGirlRepacks\\2215430': {
      'InstallLocation': 'F:\\Games\\Ghost of Tsushima DC',
      'DisplayName': "Ghost of Tsushima DIRECTOR'S CUT",
    },
    'HKCU\\Software\\FitGirlRepacks\\2651280': {
      'InstallLocation': 'F:\\Games\\Spider-Man 2',
      'DisplayName': "Marvel's Spider-Man 2",
    },
  });
  const results = await discoverFromRegistry({ regodit: fake });
  assert.strictEqual(results.length, 2);
  const got = results.find(r => r.appid === '2215430');
  assert.strictEqual(got.installFolder, 'F:\\Games\\Ghost of Tsushima DC');
  assert.strictEqual(got.discoveredVia, 'fitgirl-registry');
});

test('discoverFromRegistry finds DODI-repacked games', async () => {
  const fake = mockRegodit({
    'HKCU\\Software\\DODI Repacks': {},
    'HKCU\\Software\\DODI Repacks\\3321460': {
      'InstallPath': 'F:\\Games\\Crimson Desert',
    },
  });
  const results = await discoverFromRegistry({ regodit: fake });
  assert.strictEqual(results.length, 1);
  assert.strictEqual(results[0].appid, '3321460');
});

test('discoverFromRegistry returns empty when nothing found', async () => {
  const fake = mockRegodit({});
  const results = await discoverFromRegistry({ regodit: fake });
  assert.deepStrictEqual(results, []);
});
