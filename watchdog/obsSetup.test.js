'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { ensureAwSetup, encoderFor, profileParameters, pickMonitor, NAME, DISPLAY, GAME } = require('./obsSetup.js');

const MONITORS = [
  { itemEnabled: false, itemName: '[Select a display to capture]', itemValue: 'DUMMY' },
  { itemEnabled: true, itemName: 'Side: 3440x1440 @ -3440,0', itemValue: 'side' },
  { itemEnabled: true, itemName: 'Main: 1920x1080 @ 0,0 (Primary Monitor)', itemValue: 'main' },
];

// A fake obs-websocket client that keeps just enough state to answer the
// calls ensureAwSetup makes, and records every call in order.
function fakeObs(state = {}) {
  const s = {
    profiles: ['Untitled'],
    currentProfile: 'Untitled',
    collections: ['Untitled'],
    currentCollection: 'Untitled',
    scenes: ['Scene'],
    inputs: {},
    params: {},
    ...state,
  };
  const calls = [];
  const handlers = {
    GetProfileList: () => ({ profiles: s.profiles, currentProfileName: s.currentProfile }),
    CreateProfile: ({ profileName }) => (s.profiles.push(profileName), (s.currentProfile = profileName)),
    SetCurrentProfile: ({ profileName }) => (s.currentProfile = profileName),
    SetProfileParameter: ({ parameterCategory, parameterName, parameterValue }) =>
      (s.params[`${parameterCategory}.${parameterName}`] = parameterValue),
    GetSceneCollectionList: () => ({ sceneCollections: s.collections, currentSceneCollectionName: s.currentCollection }),
    CreateSceneCollection: ({ sceneCollectionName }) => (s.collections.push(sceneCollectionName), (s.currentCollection = sceneCollectionName)),
    SetCurrentSceneCollection: ({ sceneCollectionName }) => (s.currentCollection = sceneCollectionName),
    GetSceneList: () => ({ scenes: s.scenes.map((sceneName) => ({ sceneName })) }),
    CreateScene: ({ sceneName }) => s.scenes.push(sceneName),
    SetCurrentProgramScene: () => {},
    GetInputList: () => ({ inputs: Object.keys(s.inputs).map((inputName) => ({ inputName })) }),
    CreateInput: ({ inputName, inputKind, inputSettings }) => (s.inputs[inputName] = { inputKind, ...inputSettings }),
    GetInputSettings: ({ inputName }) => ({ inputSettings: { ...s.inputs[inputName] } }),
    GetInputPropertiesListPropertyItems: () => ({ propertyItems: MONITORS }),
    SetInputSettings: ({ inputName, inputSettings }) => Object.assign(s.inputs[inputName], inputSettings),
  };
  return {
    s,
    calls,
    call: async (name, args = {}) => {
      calls.push(name);
      if (!handlers[name]) throw new Error(`unexpected call ${name}`);
      return handlers[name](args);
    },
  };
}

test('encoder follows the video and codec options', () => {
  assert.strictEqual(encoderFor('1', '0'), 'nvenc');
  assert.strictEqual(encoderFor('1', '1'), 'nvenc_hevc');
  assert.strictEqual(encoderFor('2', '0'), 'amd');
  assert.strictEqual(encoderFor('2', '1'), 'amd_hevc');
  assert.strictEqual(encoderFor('3', '1'), 'x264');
  assert.strictEqual(encoderFor(undefined), 'x264');
});

test('profile parameters turn the replay buffer on with the chosen length', () => {
  const p = Object.fromEntries(profileParameters({ video: '1', duration: 15, framerate: 30 }).map(([c, n, v]) => [`${c}.${n}`, v]));
  assert.strictEqual(p['SimpleOutput.RecRB'], 'true');
  assert.strictEqual(p['SimpleOutput.RecRBTime'], '15');
  assert.strictEqual(p['SimpleOutput.RecFormat2'], 'mkv');
  assert.strictEqual(p['SimpleOutput.RecEncoder'], 'nvenc');
  assert.strictEqual(p['Video.FPSCommon'], '30');
  assert.strictEqual(p['Output.Mode'], 'Simple');
});

test('primary monitor is picked; a valid current choice is kept', () => {
  assert.strictEqual(pickMonitor(MONITORS), 'main');
  assert.strictEqual(pickMonitor(MONITORS, 'side'), 'side');
  assert.strictEqual(pickMonitor(MONITORS, 'unplugged'), 'main');
  assert.strictEqual(pickMonitor(MONITORS.slice(0, 2)), 'side');
  assert.strictEqual(pickMonitor([MONITORS[0]]), undefined);
});

test('fresh OBS: everything is created, display capture below game capture', async () => {
  const obs = fakeObs();
  const created = await ensureAwSetup(obs, { video: '1' });
  assert.deepStrictEqual(created, ['profile', 'scene collection', 'scene', DISPLAY, 'monitor', GAME]);
  assert.strictEqual(obs.s.currentProfile, NAME);
  assert.strictEqual(obs.s.currentCollection, NAME);
  assert.ok(obs.s.scenes.includes(NAME));
  assert.strictEqual(obs.s.inputs[DISPLAY].monitor_id, 'main');
  assert.strictEqual(obs.s.inputs[GAME].inputKind, 'game_capture');
  assert.strictEqual(obs.s.params['SimpleOutput.RecRB'], 'true');
  assert.ok(obs.calls.indexOf('CreateProfile') < obs.calls.indexOf('SetProfileParameter'), 'parameters go to the AW profile');
  const inputs = obs.calls.filter((c) => c === 'CreateInput');
  assert.strictEqual(inputs.length, 2);
});

test('second run creates nothing and only switches back to AW', async () => {
  const obs = fakeObs();
  await ensureAwSetup(obs, {});
  obs.s.currentProfile = 'Untitled';
  obs.s.currentCollection = 'Untitled';
  obs.calls.length = 0;
  const created = await ensureAwSetup(obs, {});
  assert.deepStrictEqual(created, []);
  assert.ok(obs.calls.includes('SetCurrentProfile'));
  assert.ok(obs.calls.includes('SetCurrentSceneCollection'));
  for (const c of ['CreateProfile', 'CreateSceneCollection', 'CreateScene', 'CreateInput', 'SetInputSettings']) {
    assert.ok(!obs.calls.includes(c), `${c} should not run again`);
  }
});

test('auto-update is switched off in the ini, other settings kept', () => {
  const { noAutoUpdate, setIni } = require('./obsSetup.js');
  const g = '[General]\nPre19Defaults=false\nEnableAutoUpdates=true\nLastUpdateCheck=0\n\n[BasicWindow]\nx=1\n';
  const out = noAutoUpdate(g);
  assert.match(out, /\[General\]\nPre19Defaults=false\nEnableAutoUpdates=false\nLastUpdateCheck=0/);
  assert.match(out, /\[BasicWindow\]\nx=1/);
  assert.strictEqual(noAutoUpdate(out), out, 'no change the second time');
  assert.match(noAutoUpdate('[General]\nFirstRun=true\n'), /\[General\]\nEnableAutoUpdates=false\nFirstRun=true/);
  assert.match(noAutoUpdate(''), /\[General\]\nEnableAutoUpdates=false/);
  assert.match(setIni('[A]\nk=1\n[General]\n', 'General', 'EnableAutoUpdates', 'false'), /\[A\]\nk=1\n\[General\]\nEnableAutoUpdates=false/);
});