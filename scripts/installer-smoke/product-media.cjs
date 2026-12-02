'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { setTimeout: delay } = require('node:timers/promises');

if (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
    process.env.RUNNER_OS !== 'Windows' || process.env.AW_MEDIA_SMOKE !== '1') {
  throw new Error('Product media verification requires an opted-in hosted Windows desktop.');
}

const [mode, root, evidence] = process.argv.slice(2);
const installed = createRequire(path.join(root, 'watchdog', 'watchdog.js'));
const appID = 'io.github.xan105.achievement.watcher';
const options = { video: '3', duration: '10', framerate: '30', codec: '0' };
const message = {
  appid: '991876543', gameDisplayName: 'Acceptance game', achievementName: 'MEDIA_TEST',
  achievementDisplayName: 'Achievement media ' + Date.now(), achievementDescription: 'Disposable Windows verification',
  time: Math.floor(Date.now() / 1000)
};
const write = (name, value) => fs.writeFileSync(path.join(evidence, name + '.json'), JSON.stringify(value, null, 2));

async function toast() {
  const transport = installed('./notification/transport/toast.js');
  assert(fs.existsSync(path.join(root, 'watchdog/native/WindowsToast.exe')));
  const tag = createHash('sha256').update(message.appid + ':' + message.achievementName).digest('hex').slice(0, 16);
  const request = { appID, tag, title: message.achievementDisplayName, implementation: 'installed native WinRT sender' };
  write('toast-request', request);
  await transport(message, { toast: { appid: appID, customAudio: '0', imageIntegration: '0', winrt: true } });
}

async function video() {
  const media = installed('./obsHandler.js');
  const owned = path.join(process.env.APPDATA, 'Achievement Watcher/obs');
  const exe = path.join(owned, 'bin/64bit/obs64.exe');
  assert(!fs.existsSync(exe), 'Expected a fresh profile with no product-owned OBS.');
  await media.enableObs(true, false, options);
  assert(!fs.existsSync(owned), 'Declining OBS must leave no download.');
  write('video-opt-out', { downloaded: false });
  await media.enableObs(true, true, options);
  assert(fs.existsSync(exe), 'Opt-in did not install the product-pinned OBS binary.');
  await media.startObs();

  const { OBSWebSocket } = installed('obs-websocket-js');
  const observer = new OBSWebSocket();
  const config = JSON.parse(fs.readFileSync(path.join(owned, 'config/obs-studio/plugin_config/obs-websocket/config.json'), 'utf8'));
  await observer.connect('ws://127.0.0.1:' + config.server_port, config.server_password);
  try {
    const version = await observer.call('GetVersion');
    const { currentProgramSceneName } = await observer.call('GetCurrentProgramScene');
    const encoder = await observer.call('GetProfileParameter', { parameterCategory: 'SimpleOutput', parameterName: 'RecEncoder' });
    const { outputActive } = await observer.call('GetReplayBufferStatus');
    write('obs-status', { version: version.obsVersion, currentProgramSceneName, encoder: encoder.parameterValue, outputActive });
    assert.equal(currentProgramSceneName, 'AW');
    assert.equal(encoder.parameterValue, 'x264');
    assert.equal(outputActive, true);
    await delay(11000);

    const optionsForUnlock = {
      notify: false, transport: { toast: false, chromium: false }, toast: {}, rumble: false,
      souvenir: { video: '3', video_options: { ...options, custom_dir: evidence } },
    };
    const { watchEarnedGame } = require('./earned-game.cjs');
    const earned = await watchEarnedGame({ root, evidence, gameDir: path.join(process.env.GITHUB_WORKSPACE, 'licensed-game') });
    await installed('./notification/toaster.js')(earned, optionsForUnlock);
    const sanitize = installed('@xan105/fs').win32.sanitizeFileName;
    const file = path.join(evidence, sanitize(earned.gameDisplayName), sanitize(earned.achievementDisplayName) + '.mkv');
    for (let i = 0; i < 100 && !fs.existsSync(file); i++) await delay(300);
    assert(fs.existsSync(file), 'The achievement souvenir was never saved at the user-selected path.');

    const header = Buffer.alloc(4);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, header, 0, header.length, 0); } finally { fs.closeSync(fd); }
    assert.equal(header.toString('hex'), '1a45dfa3', 'The saved .mkv must be a Matroska container.');
    const decoder = path.join(root, 'watchdog/node_modules/@xan105/video-capture/lib/dist/ffmpeg.exe');
    const raw = execFileSync(decoder, ['-hide_banner', '-loglevel', 'error', '-i', file, '-map', '0:v:0',
      '-vf', 'fps=3,scale=32:18', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'], { windowsHide: true, timeout: 90000 });
    const pixels = 32 * 18;
    const frames = Math.floor(raw.length / (pixels * 3));
    let redFrames = 0, greenFrames = 0;
    for (let frame = 0; frame < frames; frame++) {
      let red = 0, green = 0;
      for (let i = 0; i < pixels; i++) {
        const at = (frame * pixels + i) * 3;
        const [r, g, b] = raw.subarray(at, at + 3);
        if (r > 90 && r > g * 1.6 && r > b * 1.6) red++;
        if (g > 90 && g > r * 1.6 && g > b * 1.6) green++;
      }
      if (red > pixels * 0.15) redFrames++;
      if (green > pixels * 0.15) greenFrames++;
    }
    write('video-frames', { file: path.relative(evidence, file), bytes: fs.statSync(file).size, framesAt3fps: frames, redFrames, greenFrames });
    assert(frames >= 6 && redFrames >= 2 && greenFrames >= 2, 'Decoded clip did not contain the moving desktop fixture.');
  } finally {
    await observer.disconnect();
    await media.enableObs(false);
    const stopped = execFileSync('powershell.exe', ['-NoProfile', '-Command', "(@(Get-Process obs64 -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:AW_MEDIA_OBS }).Count)"],
      { env: { ...process.env, AW_MEDIA_OBS: exe }, windowsHide: true, encoding: 'utf8' }).trim();
    assert.equal(stopped, '0', 'The product-owned recorder continued running after opting out.');
    write('video-disabled', { ownedRecorderCount: Number(stopped) });
  }
}

const deadline = setTimeout(() => { console.error('Media check exceeded 7 minutes'); process.exit(1); }, 7 * 60000);
(mode === 'toast' ? toast() : video()).then(
  () => { clearTimeout(deadline); process.exit(0); },
  error => { console.error(error); process.exit(1); }
);
