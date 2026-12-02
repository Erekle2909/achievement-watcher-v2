'use strict';
/*
 * Creates what video souvenirs need inside Achievement Watcher's own OBS
 * (portable, separate from any OBS the user has): an "AW" profile with the
 * replay buffer on, and an "AW" scene collection whose "AW" scene holds a
 * display capture with a game capture on top. Safe to run on every connect:
 * existing items are reused, missing ones are created.
 */

const NAME = 'AW';
const DISPLAY = 'AW display capture';
const GAME = 'AW game capture';

// OBS simple-output encoder ids, by the app's video option (1 NVIDIA, 2 AMD, 3 software x264)
// and codec option (0 H.264, 1 HEVC).
function encoderFor(video, codec) {
  const hevc = String(codec) === '1';
  if (String(video) === '1') return hevc ? 'nvenc_hevc' : 'nvenc';
  if (String(video) === '2') return hevc ? 'amd_hevc' : 'amd';
  return 'x264';
}

function profileParameters(opts = {}) {
  return [
    ['Output', 'Mode', 'Simple'],
    ['SimpleOutput', 'RecRB', 'true'],
    ['SimpleOutput', 'RecRBTime', String(opts.duration || 20)],
    ['SimpleOutput', 'RecFormat2', 'mkv'],
    ['SimpleOutput', 'RecQuality', 'Small'],
    ['SimpleOutput', 'RecEncoder', encoderFor(opts.video, opts.codec)],
    ['Video', 'FPSCommon', String(opts.framerate || 60)],
  ];
}

// monitor_id items as OBS lists them: a disabled "[Select a display]" entry,
// then one per monitor, the primary one named "... (Primary Monitor)".
function pickMonitor(items = [], current) {
  const usable = items.filter((i) => i.itemEnabled);
  if (current && usable.some((i) => i.itemValue === current)) return current;
  const primary = usable.find((i) => /\(Primary Monitor\)/i.test(i.itemName));
  return (primary || usable[0] || {}).itemValue;
}

/**
 * @param {{call: Function}} obs connected obs-websocket client
 * @param {object} opts souvenir_video options
 * @returns {Promise<string[]>} what was created (for the log)
 */
async function ensureAwSetup(obs, opts = {}) {
  const created = [];

  const profiles = await obs.call('GetProfileList');
  if (!profiles.profiles.includes(NAME)) {
    await obs.call('CreateProfile', { profileName: NAME }); // also switches to it
    created.push('profile');
  } else if (profiles.currentProfileName !== NAME) {
    await obs.call('SetCurrentProfile', { profileName: NAME });
  }
  for (const [parameterCategory, parameterName, parameterValue] of profileParameters(opts)) {
    await obs.call('SetProfileParameter', { parameterCategory, parameterName, parameterValue });
  }

  const collections = await obs.call('GetSceneCollectionList');
  if (!collections.sceneCollections.includes(NAME)) {
    await obs.call('CreateSceneCollection', { sceneCollectionName: NAME }); // also switches to it
    created.push('scene collection');
  } else if (collections.currentSceneCollectionName !== NAME) {
    await obs.call('SetCurrentSceneCollection', { sceneCollectionName: NAME });
  }

  const { scenes } = await obs.call('GetSceneList');
  if (!scenes.some((s) => s.sceneName === NAME)) {
    await obs.call('CreateScene', { sceneName: NAME });
    created.push('scene');
  }
  await obs.call('SetCurrentProgramScene', { sceneName: NAME });

  const { inputs } = await obs.call('GetInputList');
  const has = (name) => inputs.some((i) => i.inputName === name);
  // CreateInput puts the new item on top, so the display goes first and the
  // game capture ends up above it.
  if (!has(DISPLAY)) {
    await obs.call('CreateInput', { sceneName: NAME, inputName: DISPLAY, inputKind: 'monitor_capture', inputSettings: {} });
    created.push(DISPLAY);
  }
  // A display capture without a monitor records black frames, so point it at
  // the primary monitor (or the first one) when it has none or a stale one.
  const { inputSettings } = await obs.call('GetInputSettings', { inputName: DISPLAY });
  const { propertyItems } = await obs.call('GetInputPropertiesListPropertyItems', { inputName: DISPLAY, propertyName: 'monitor_id' });
  const monitor = pickMonitor(propertyItems, inputSettings.monitor_id);
  if (monitor && monitor !== inputSettings.monitor_id) {
    await obs.call('SetInputSettings', { inputName: DISPLAY, inputSettings: { monitor_id: monitor } });
    created.push('monitor');
  }
  if (!has(GAME)) {
    await obs.call('CreateInput', {
      sceneName: NAME,
      inputName: GAME,
      inputKind: 'game_capture',
      inputSettings: { capture_mode: 'window' },
    });
    created.push(GAME);
  }
  return created;
}

// Sets key=value under [section] of an ini text, adding either when missing.
function setIni(text, section, key, value) {
  const lines = String(text || '').split(/\r?\n/);
  const head = lines.findIndex((l) => l.trim() === `[${section}]`);
  if (head === -1) return [...lines.filter((l, i) => l || i < lines.length - 1), `[${section}]`, `${key}=${value}`, ''].join('\n');
  let end = lines.findIndex((l, i) => i > head && /^\s*\[/.test(l));
  if (end === -1) end = lines.length;
  const at = lines.findIndex((l, i) => i > head && i < end && l.split('=')[0].trim() === key);
  if (at !== -1) lines[at] = `${key}=${value}`;
  else lines.splice(head + 1, 0, `${key}=${value}`);
  return lines.join('\n');
}

// Our OBS is a pinned portable copy: its updater must never ask. OBS keeps
// this in global.ini (older) or user.ini (30+), so both get it.
function noAutoUpdate(text) {
  return setIni(text, 'General', 'EnableAutoUpdates', 'false');
}

module.exports = { setIni, noAutoUpdate, ensureAwSetup, encoderFor, profileParameters, pickMonitor, NAME, DISPLAY, GAME };
