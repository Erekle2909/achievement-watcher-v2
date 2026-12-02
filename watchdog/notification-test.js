'use strict';

const os = require('os');
const path = require('path');
const toast = require('./native/toast.js');
const balloon = require('powerballoon');
const getStartApps = require('get-startapps');
const regedit = require('regodit');
const gntp = require('./notification/transport/gntp.js');
const settings = require('./settings.js');
const xinput = require('xinput-ffi');
const player = require('node-wav-player');

const cfg_file = path.join(process.env['APPDATA'], 'Achievement Watcher/cfg', 'options.ini');

const winRT = toast.isWinRTAvailable();

module.exports.toast = async () => {
  try {
    const options = await settings.load(cfg_file);

    const hasXboxOverlay = await getStartApps.has({ id: 'GamingOverlay' });
    const win_ver = os.release().split('.');

    let message;
    if (!winRT || (winRT && options.notification_transport.winRT === false)) {
      message = 'PowerShell';
    } else {
      message = 'WinRT';
    }

    let soundFile;
    if (options.notification_toast.customToastAudio === '2' || options.notification_toast.customToastAudio === '1') {
      let toastAudio = require(path.join(__dirname, './util/toastAudio.js'));
      soundFile =
        options.notification_toast.customToastAudio === '1'
          ? path.join(process.env.SystemRoot || process.env.WINDIR, 'media', toastAudio.getDefault())
          : toastAudio.getCustom();
    }
    let payload = {
      appID: 'Microsoft.XboxApp_8wekyb3d8bbwe!Microsoft.XboxApp',
      uniqueID: 'TOAST_TEST',
      title: 'Achievement Watcher',
      message: options.notification.showDesc ? `${message}\nHello World` : `${message}`,
      icon: 'https://steamcdn-a.akamaihd.net/steamcommunity/public/images/apps/480/winner.jpg',
      attribution: 'Achievement',
      silent: options.notification_toast.customToastAudio == '0' || soundFile ? true : false,
      audio: options.notification_toast.customToastAudio == '2' ? 'ms-winsoundevent:Notification.Achievement' : null,
    };

    if (options.notification_toast.groupToast) payload.group = { id: 'TOAST_TEST_GROUP', title: 'Achievement Watcher' };

    if (options.notification_transport.winRT === false) payload.disableWinRT = true;

    if (options.notification_advanced.appID && options.notification_advanced.appID !== '') {
      payload.appID = options.notification_advanced.appID;
    } else if (win_ver[0] == '6' && (win_ver[1] == '3' || win_ver[1] == '2')) {
      payload.appID = 'microsoft.XboxLIVEGames_8wekyb3d8bbwe!Microsoft.XboxLIVEGames';
    } else if (hasXboxOverlay === true) {
      payload.appID = 'Microsoft.XboxGamingOverlay_8wekyb3d8bbwe!App';
    }

    try {
      if (soundFile)
        player.play({ path: soundFile }).catch((e) => {
          const debug = require('./util/log.js');
          debug.log(`Error playing toast sound:  ${e}`);
        });
      await toast(payload);
    } catch (err) {
      if (options.notification_transport.balloon) {
        try {
          await balloon({
            title: payload.title,
            message: options.notification.showDesc ? 'Balloon Fallback\nHello World' : 'Balloon Fallback',
            ico: './notification/icon/icon.ico',
          });
        } catch (err) {
          throw err;
        }
      } else {
        throw err;
      }
    }

    if (options.notification.rumble) {
      xinput.rumble().catch(() => {});
    }
  } catch (err) {
    throw err;
  }
};

module.exports.gntp = async () => {
  try {
    const options = await settings.load(cfg_file);

    if (await gntp.hasGrowl()) {
      await gntp.send({
        title: 'Achievement Watcher',
        message: options.notification.showDesc ? 'Grrr!\nHello World' : 'Grrr!',
        icon: './notification/icon/icon.png',
      });

      if (options.notification.rumble) {
        xinput.rumble().catch(() => {});
      }
    } else {
      throw 'GNTP endpoint unreachable!';
    }
  } catch (err) {
    throw err;
  }
};

// Called by the application over an owned child-process handle.
if (require.main === module) {
  const action = process.argv[2];
  if (action !== 'toast' && action !== 'gntp') process.exitCode = 2;
  else module.exports[action]().catch(error => { console.error(String(error)); process.exitCode = 1; });
}
