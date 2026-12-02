'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { execFile } = require('child_process');
const { promisify } = require('util');
const execFileAsync = promisify(execFile);

function register(getMainWindow) {
  const { app, ipcMain } = require('electron');
  const install = app.isPackaged ? path.dirname(process.execPath) : path.dirname(app.getAppPath());
  const expectedPage = pathToFileURL(path.join(app.getAppPath(), 'view', 'app.html')).href;
  const manager = () => require(path.join(install, 'watchdog', 'dllManager'));

  function authorize(event) {
    const main = getMainWindow();
    if (!main || event.sender !== main.webContents || event.senderFrame !== main.webContents.mainFrame ||
        event.senderFrame.url.split(/[?#]/, 1)[0] !== expectedPage) {
      throw Error('Only the main application window can request this operation.');
    }
  }

  ipcMain.handle('manage-game-files', async (event, action, appid) => {
    authorize(event);
    try {
      if (action === 'scan') {
        const registryJS = require('registry-js');
        const hive = registryJS.HKEY.HKEY_CURRENT_USER;
        const registry = await manager().scanLibrary({ regodit: { promises: {
          RegListAllSubkeys: (_scope, key) => registryJS.enumerateKeys(hive, key),
          RegQueryStringValue: (_scope, key, name) => registryJS.enumerateValues(hive, key).find(e => e.name === name)?.data,
        } } });
        return { success: true, registry };
      }
      if (typeof appid !== 'string' || !/^\d{1,12}$/.test(appid)) throw Error('Invalid game ID.');
      if (action !== 'swap' && action !== 'revert') throw Error('Unknown game file operation.');
      const result = action === 'swap' ? await manager().swapGame(appid) : await manager().revertGame(appid);
      return result.ok ? { success: true, backupPath: result.backupPath } :
        { success: false, error: { code: result.error.code, userMessage: result.error.userMessage } };
    } catch (error) {
      return { success: false, error: { userMessage: error.message || String(error) } };
    }
  });

  ipcMain.handle('test-native-notification', async (event, transport) => {
    authorize(event);
    if (!['toast','gntp'].includes(transport)) throw Error('Unknown notification type.');
    const daemon = path.join(install, 'watchdog');
    await execFileAsync(path.join(install, 'node', 'node.exe'), [path.join(daemon, 'notification-test.js'), transport],
      { cwd: daemon, windowsHide: true, timeout: 30000 });
  });

  app.whenReady().then(() => manager().recoverPending()).catch(error => console.error('Game-file recovery:', error.message));
}
module.exports = { register };
