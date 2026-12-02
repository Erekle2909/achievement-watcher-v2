const { execFileSync, spawn } = require('child_process');
const OBSWebSocket = require('obs-websocket-js').OBSWebSocket;
const obs = new OBSWebSocket();
const fs = require('fs');
const path = require('path');
const debug = require('./util/log.js');
const crypto = require('crypto');
const { ensureAwSetup, setIni, profileParameters } = require('./obsSetup.js');

const { hasPortableObs, installPortableObs } = require('./obsInstall.js');
const extractFolder = path.join(process.env.APPDATA, 'Achievement Watcher', 'obs');
// Our OBS runs with --portable, so its settings live inside its own folder and
// never touch an OBS the user installed (profiles, scenes, websocket port).
const obs_exe = path.join(extractFolder, 'bin', '64bit', 'obs64.exe');
const obs_path = path.join(extractFolder, 'config', 'obs-studio');
const WS_PORT = 4466; // not OBS's default 4455, which the user's own OBS may use
const crash_file = path.join(obs_path, 'safe_mode');
const crash_folder = path.join(obs_path, '.sentinel');
const settings_file = path.join(obs_path, 'plugin_config/obs-websocket', 'config.json');
let config;
let obsCheckInterval = null;
let isEnabled = false;
let installing = null;
let videoOptions = {};

obs.on('ConnectionOpened', () => {
  obs.connected = true;
});

obs.on('ConnectionClosed', () => {
  obs.connected = false;
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function switchProfileAndSceneCollection() {
  const created = await ensureAwSetup(obs, videoOptions);
  if (created.length) debug.log(`OBS: created ${created.join(', ')}`);
}

function watchObs() {
  if (obsCheckInterval !== null) return;
  obsCheckInterval = setInterval(() => {
    startObs().catch(error => debug.error(error.message));
  }, 30000);
}

// One connection attempt at a time: startObs, the 30 s watch and a restart
// can all ask for it, and parallel attempts fight over the same socket.
let connecting = null;
function connectToObs() {
  if (!connecting) connecting = tryConnect().finally(() => (connecting = null));
  return connecting;
}

async function tryConnect() {
  const maxRetries = 6;
  let attempt = 0;
  if (obs.connected) return;

  while (isEnabled && attempt < maxRetries) {
    try {
      if (!obs.connected) {
        const address = 'ws://127.0.0.1:' + config.server_port;
        const password = config.server_password;

        if (config.auth_required) {
          await obs.connect(address, password);
        } else {
          await obs.connect(address);
        }
      }

      await sleep(5000); // wait a bit after connecting
      if (!isEnabled) return;
      await switchProfileAndSceneCollection();
      const { outputActive } = await obs.call('GetReplayBufferStatus');
      if (!outputActive) {
        await obs.call('StartReplayBuffer');
        const deadline = Date.now() + 10000;
        while (!(await obs.call('GetReplayBufferStatus')).outputActive) {
          if (!isEnabled) return;
          if (Date.now() >= deadline) throw new Error('OBS did not activate the replay buffer.');
          await sleep(150);
        }
      }

      debug.log('Connected to OBS');
      return; // success! exit the function
    } catch (e) {
      attempt++;
      if (e.code === 'ECONNREFUSED') {
        debug.log(`Attempt ${attempt}/${maxRetries}: OBS not ready or connection refused.`);
      } else {
        debug.error(`Attempt ${attempt}/${maxRetries}: ${e}`);
      }

      if (attempt < maxRetries) {
        await sleep(5000); // wait before retrying
      } else {
        throw new Error('OBS replay setup failed after six attempts: ' + e.message);
      }
    }
  }
}

function deleteCrashFile() {
  if (fs.existsSync(crash_file)) {
    fs.unlinkSync(crash_file);
  }
  if (!fs.existsSync(crash_folder)) return;
  const items = fs.readdirSync(crash_folder);
  for (const item of items) {
    if (fs.lstatSync(path.join(crash_folder, item)).isFile()) fs.unlinkSync(path.join(crash_folder, item));
  }
}

function writeIniSettings(file, parameters) {
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const after = parameters.reduce((text, [section, key, value]) => setIni(text, section, key, value), before);
  if (before !== after) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, after, 'utf8');
  }
}

function preparePortableProfile() {
  // OBS builds the replay output when it loads the profile. Changing RecRB over
  // WebSocket after that point leaves the first session without a replay output.
  const global = [['General', 'EnableAutoUpdates', 'false'], ['General', 'FirstRun', 'true'],
    ['Basic', 'Profile', 'AW'], ['Basic', 'ProfileDir', 'AW'], ['Basic', 'ConfigOnNewProfile', 'false']];
  for (const name of ['user.ini', 'global.ini']) writeIniSettings(path.join(obs_path, name), global);
  writeIniSettings(path.join(obs_path, 'basic/profiles/AW/basic.ini'),
    [['General', 'Name', 'AW'], ...profileParameters(videoOptions)]);
}


// obs-websocket settings of our OBS: on, our own port, a random password.
function checkSettings() {
  try {
    config = JSON.parse(fs.readFileSync(settings_file, 'utf-8'));
  } catch {
    config = {};
  }
  const wanted = {
    alerts_enabled: false,
    auth_required: true,
    first_load: false,
    server_enabled: true,
    server_port: WS_PORT,
    server_password: config.server_password || crypto.randomBytes(12).toString('hex'),
  };
  if (Object.keys(wanted).every((k) => config[k] === wanted[k])) return;
  config = { ...config, ...wanted };
  fs.mkdirSync(path.dirname(settings_file), { recursive: true });
  fs.writeFileSync(settings_file, JSON.stringify(config, null, 2), 'utf8');
}

const OBS_ARGS = ['--portable', '--multi', '--minimize-to-tray', '--disable-updater'];

// PowerShell filter for obs64.exe processes started from our folder only.
const ourObsFilter = `Get-Process obs64 -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${obs_exe.replace(/'/g, "''")}' }`;

function ownedProcessCommand(command) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command],
    { windowsHide: true, timeout: 15000, encoding: 'utf8' });
}

function stopOwnedObs() {
  ownedProcessCommand(ourObsFilter + ' | ForEach-Object { if (!$_.HasExited) { $_.Kill(); if (!$_.WaitForExit(8000)) { throw "OBS did not exit" } } }');
}

function isRunning() {
  try {
    const output = ownedProcessCommand('@(' + ourObsFilter + ').Count');
    return parseInt(output.toString().trim(), 10) > 0;
  } catch (err) {
    debug.error('Error checking running processes:', err);
    obs.connected = false;
    return false;
  }
}

async function recordGame(game) {
  if (!isEnabled) return;
  await startObs();

  let window = '' + game.name.replace(/:/g, '') + ':AWwatchdog:' + game.binary; //title:something:exe;
  await obs.call('SetInputSettings', {
    inputName: 'AW game capture', // your source name in OBS
    inputSettings: {
      window,
    },
    overlay: true,
  });
  await sleep(500);

  const { windowManager } = require('node-window-manager');
  const primary = windowManager.getPrimaryMonitor();
  const width = primary.getBounds().width;
  const height = primary.getBounds().height;
  const t = { sceneItemTransform: {} };
  t.sceneItemTransform = {};
  t.sceneItemTransform.positionX = 0;
  t.sceneItemTransform.positionY = 0;
  t.sceneItemTransform.boundsType = 'OBS_BOUNDS_STRETCH';
  t.sceneItemTransform.width = width;
  t.sceneItemTransform.height = height;
  t.sceneItemTransform.sourceHeight = height;
  t.sceneItemTransform.sourceWidth = width;
  t.sceneItemTransform.scaleX = 1;
  t.sceneItemTransform.scaleY = 1;
  t.sceneItemTransform.boundsWidth = width;
  t.sceneItemTransform.boundsHeight = height;
  await sleep(5000);
  const gameDisplayID = await obs.call('GetSceneItemId', { sceneName: 'AW', sourceName: 'AW game capture' });
  const a = await obs.call('GetSceneItemTransform', { sceneName: 'AW', sceneItemId: gameDisplayID.sceneItemId });
  await obs.call('SetSceneItemTransform', { sceneName: 'AW', sceneItemId: gameDisplayID.sceneItemId, sceneItemTransform: t.sceneItemTransform });
  //debug.log(`attached OBS to ${game.name}'s window (${png.width}x${png.height})`);
}

// OBS Studio is only downloaded after the user approved it in Settings
// (souvenir_video.obsConsent). A copy that is already there is used as is.
async function enableObs(state = true, consent = false, options = {}) {
  isEnabled = state;
  videoOptions = options || {};
  if (!state) {
    clearInterval(obsCheckInterval);
    obsCheckInterval = null;
    if (obs.connected) await obs.disconnect();
    if (fs.existsSync(obs_exe) && isRunning()) stopOwnedObs();
    return;
  }
  if (!consent && !hasPortableObs(extractFolder)) {
    isEnabled = false;
    debug.log('Video souvenir is on, but downloading OBS Studio was not approved; skipping it.');
    return;
  }
  try {
    if (!installing) installing = installPortableObs(extractFolder).finally(() => { installing = null; });
    await installing;
  } catch (err) {
    isEnabled = false;
    debug.error(`Video souvenir disabled: could not download OBS Studio (${err.message})`);
  }
}

async function startObs(kill = false) {
  if (!isEnabled) return;
  checkSettings();

  const running = isRunning();
  if (!running || kill) {
    if (running) stopOwnedObs();
    preparePortableProfile();
    deleteCrashFile();

    // --disable-updater: our OBS is a pinned copy; its own updater asks on
    // every start and fails, since a portable zip has no updater.exe.
    const obs = spawn(obs_exe, OBS_ARGS, {
      cwd: path.dirname(obs_exe),
      detached: true,
      stdio: 'ignore',
      shell: false,
      windowsHide: true,
    });
    obs.on('error', (err) => debug.error(`Could not start OBS Studio: ${err.message}`));
    obs.unref(); // Let it run independently
    debug.log('Started OBS minimized.');
  }
  await sleep(2000);
  await connectToObs();
  if (isEnabled) watchObs();
}

async function setRecordPath(dir) {
  if (!isEnabled) return;
  await sleep(1000);
  if (!obs.connected) await connectToObs();
  const r = await obs.call('SetRecordDirectory', { recordDirectory: dir });
}

async function setRecordResolution() {
  if (!isEnabled) return;
  await startObs();
  try {
    const { windowManager } = require('node-window-manager');
    const primary = windowManager.getPrimaryMonitor();
    const width = primary.getBounds().width;
    const height = primary.getBounds().height;
    const displayID = await obs.call('GetSceneItemId', { sceneName: 'AW', sourceName: 'AW display capture' });
    const { outputActive } = await obs.call('GetReplayBufferStatus');
    if (outputActive) {
      await obs.call('StopReplayBuffer');
      const deadline = Date.now() + 10000;
      while ((await obs.call('GetReplayBufferStatus')).outputActive) {
        if (!isEnabled) return;
        if (Date.now() >= deadline) throw new Error('Timed out pausing the replay buffer to update its resolution.');
        await sleep(250);
      }
    }
    await obs.call('SetVideoSettings', { baseWidth: width, baseHeight: height, outputHeight: height, outputWidth: width });
    let t = {};
    t.positionX = 0;
    t.positionY = 0;
    t.boundsType = 'OBS_BOUNDS_NONE';
    t.width = width;
    t.height = height;
    t.sourceHeight = height;
    t.sourceWidth = width;
    t.scaleX = 1;
    t.scaleY = 1;

    await obs.call('SetSceneItemTransform', { sceneName: 'AW', sceneItemId: displayID.sceneItemId, sceneItemTransform: t });
    await obs.call('StartReplayBuffer');
    debug.log('OBS settings initialized');
  } catch (e) {
    debug.warn(e);
    if (isEnabled && !(await obs.call('GetReplayBufferStatus')).outputActive) await obs.call('StartReplayBuffer');
  }
}

async function saveAndMoveReplay(destination, overwrite = true) {
  if (!isEnabled) throw new Error('OBS video souvenirs are disabled.');
  if (!overwrite && fs.existsSync(destination)) return;
  const { outputActive } = await obs.call('GetReplayBufferStatus');
  if (!outputActive) await obs.call('StartReplayBuffer');
  await sleep(2000);
  let onSaved;
  let timer;
  const saved = new Promise((resolve, reject) => {
    onSaved = event => resolve(event.savedReplayPath);
    obs.once('ReplayBufferSaved', onSaved);
    timer = setTimeout(() => reject(new Error('OBS did not finish saving the replay within 30 seconds.')), 30000);
  });
  let source;
  try {
    [, source] = await Promise.all([obs.call('SaveReplayBuffer'), saved]);
  } finally {
    clearTimeout(timer);
    obs.off('ReplayBufferSaved', onSaved);
  }
  await fs.promises.mkdir(path.dirname(destination), { recursive: true });
  try {
    await fs.promises.rename(source, destination);
  } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    // A custom souvenir folder may reside on a different drive from the OBS buffer.
    const temp = destination + '.' + crypto.randomUUID() + '.partial';
    try {
      await fs.promises.copyFile(source, temp, fs.constants.COPYFILE_EXCL);
      await fs.promises.rename(temp, destination);
      await fs.promises.unlink(source);
    } finally {
      await fs.promises.rm(temp, { force: true });
    }
  }
  debug.log('Replay moved to ' + destination);
}

module.exports = { enableObs, startObs, recordGame, setRecordPath, setRecordResolution, saveAndMoveReplay };
