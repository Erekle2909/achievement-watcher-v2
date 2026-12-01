'use strict';
/*
 * Video souvenirs are recorded with OBS Studio, which is not part of
 * Achievement Watcher. The watchdog downloads a portable copy, but only after
 * the user approved it here (souvenir_video.obsConsent). Cancel is the default
 * button, and turning the feature off offers to delete the download again.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const OBS_VERSION = '32.0.2';
const DOWNLOAD_MB = 184;
const DISK_MB = 460;

function obsDir(appData = process.env.APPDATA) {
  return path.join(appData, 'Achievement Watcher', 'obs');
}

function isDownloaded(dir = obsDir()) {
  return fs.existsSync(path.join(dir, 'bin', '64bit', 'obs64.exe'));
}

/**
 * Ask before the first download. Returns false when video souvenirs must stay
 * off (the user cancelled); `video` is then reset to '0' in `cfg`.
 */
function confirmDownload(cfg, remote, dir = obsDir()) {
  if (cfg.video === '0' || cfg.obsConsent === true || isDownloaded(dir)) return true;
  const choice = remote.dialog.showMessageBoxSync(remote.getCurrentWindow(), {
    type: 'question',
    title: 'Video souvenir needs OBS Studio',
    message: 'Download OBS Studio to record video souvenirs?',
    detail:
      'Video souvenirs are recorded with OBS Studio, a separate free program that is not part of Achievement Watcher.\n\n' +
      `If you continue, the portable OBS Studio ${OBS_VERSION} is downloaded from its official GitHub release ` +
      `(github.com/obsproject/obs-studio): about ${DOWNLOAD_MB} MB, ${DISK_MB} MB on disk, saved to\n${dir}\n\n` +
      'Nothing is installed system-wide. Turning video souvenir off lets you delete it again. ' +
      'Screenshot souvenirs do not need OBS.',
    buttons: ['Cancel', 'Download OBS Studio'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (choice === 1) {
    cfg.obsConsent = true;
    return true;
  }
  cfg.video = '0';
  return false;
}

// Stop only the OBS that runs from our folder, never one the user started.
function stopOurObs(dir) {
  const exe = path.join(dir, 'bin', '64bit', 'obs64.exe').replace(/'/g, "''");
  try {
    execFileSync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Get-Process obs64 -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${exe}' } | Stop-Process -Force`,
    ]);
  } catch {
    /* nothing running */
  }
}

/**
 * When video souvenirs were just turned off and OBS was downloaded, offer to
 * delete it. Keep is the default. Returns true when it was removed.
 */
function offerRemoval(previousVideo, cfg, remote, dir = obsDir(), { stop = stopOurObs } = {}) {
  if (previousVideo === '0' || cfg.video !== '0' || !fs.existsSync(dir)) return false;
  const choice = remote.dialog.showMessageBoxSync(remote.getCurrentWindow(), {
    type: 'question',
    title: 'Remove OBS Studio?',
    message: 'Delete the OBS Studio copy downloaded for video souvenirs?',
    detail: `This frees about ${DISK_MB} MB:\n${dir}\n\nYou will be asked again before it is downloaded next time.`,
    buttons: ['Keep', 'Delete'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
  });
  if (choice !== 1) return false;
  stop(dir);
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    cfg.obsConsent = false;
    return true;
  } catch (err) {
    remote.dialog.showMessageBoxSync(remote.getCurrentWindow(), {
      type: 'warning',
      title: 'OBS Studio not removed',
      message: `Could not delete ${dir}`,
      detail: `${err.message}\n\nClose OBS Studio and try again, or delete the folder by hand.`,
    });
    return false;
  }
}

module.exports = { confirmDownload, offerRemoval, isDownloaded, obsDir, OBS_VERSION, DOWNLOAD_MB, DISK_MB };
