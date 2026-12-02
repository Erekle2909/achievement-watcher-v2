'use strict';

const { app, ipcMain, BrowserWindow, shell, dialog } = require('electron');
const path = require('path');
const fsp = require('fs/promises');
const { fetchIcon } = require('../parser/steam');
const gameManage = require('../parser/gameManage.js');
const addGame = require('../parser/addGame.js');
const { pathToFileURL } = require('url');
const achievementsJS = require(path.join(__dirname, '../parser/achievements.js'));
achievementsJS.initDebug({ isDev: app.isDev || false, userDataPath: app.getPath('userData') });
const settingsJS = require(path.join(__dirname, '../settings.js'));
settingsJS.setUserDataPath(app.getPath('userData'));
const { getSteamUsersList } = require(path.join(__dirname, '../parser/steam.js'));
const { randomUUID } = require('crypto');
const { getUserExclusion } = require('../parser/blacklist.js');
const languages = new Set(require('../locale/steam.json').map((lang) => lang.api));
const pendingDeletes = new WeakMap();
const pickedFolders = new WeakMap();
let getMainWindow = () => null;
module.exports.setMainWindowProvider = (provider) => { getMainWindow = provider; };

function requireLibrary(event) {
  const contents = getMainWindow()?.webContents;
  const page = pathToFileURL(path.join(app.getAppPath(), 'view/app.html')).href;
  if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame || event.senderFrame.url !== page) {
    throw new Error('This operation requires the library window');
  }
  return contents;
}

async function archivedPlan(appid) {
  if (!(await getUserExclusion()).some(id => String(id) === String(appid))) throw new Error('Restore or archive state changed');
  return gameManage.planDelete(appid, { appDataPath: app.getPath('userData') });
}

// Handler for renderer process
ipcMain.handle('get-app-name', () => {
  return app.getName();
});
ipcMain.handle('get-user-data-path', () => {
  return app.getPath('userData');
});

ipcMain.on('get-app-name-sync', (event) => {
  event.returnValue = app.getName();
});

ipcMain.on('get-user-data-path-sync', (event) => {
  const t = app.getPath('userData');
  event.returnValue = t;
});

ipcMain.on('get-steam-user-list', async (event) => {
  await getSteamUsersList()
    .then((p) => (event.returnValue = p))
    .catch((err) => (event.returnValue = null));
});

ipcMain.on('fetch-icon', async (event, url, appid) => {
  await fetchIcon(url, appid).then((p) => (event.returnValue = pathToFileURL(p).href));
});

// Archive/Delete: preview what a permanent delete would remove (for the confirm dialog).
ipcMain.handle('plan-delete-game', async (event, { appid }) => {
  const contents = requireLibrary(event);
  const plan = await archivedPlan(appid);
  const token = randomUUID();
  pendingDeletes.set(contents, { token, plan, expires: Date.now() + 300000 });
  return { ...plan, token };
});

// Execute permanent delete: emulator save folders -> Recycle Bin (shell.trashItem),
// AW steam_cache -> removed. Runs in main so trashItem is available.
ipcMain.handle('delete-game-forever', async (event, { appid, token }) => {
  const contents = requireLibrary(event);
  const pending = pendingDeletes.get(contents);
  pendingDeletes.delete(contents);
  if (!pending || token !== pending.token || Date.now() > pending.expires) throw new Error('Preview the deletion again');
  const plan = await archivedPlan(appid);
  if (JSON.stringify(plan) !== JSON.stringify(pending.plan)) throw new Error('Files changed; preview the deletion again');
  return gameManage.deleteGameData(appid, { plan, trash: (p) => shell.trashItem(p) });
});

// "+ Add game": pick the game's folder.
ipcMain.handle('pick-game-path', async (event) => {
  const contents = requireLibrary(event);
  const win = BrowserWindow.fromWebContents(contents);
  const r = await dialog.showOpenDialog(win, {
    title: 'Select your game folder (the one with steam_settings)',
    properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths.length) return { canceled: true };
  pickedFolders.set(contents, r.filePaths[0]);
  return { folder: r.filePaths[0] };
});

// Detect App ID + achievement schema from the folder, seed AW so the game shows at 0%.
ipcMain.handle('add-game', async (event, { folder, manualAppid, lang }) => {
  const contents = requireLibrary(event);
  if (pickedFolders.get(contents) !== folder || typeof folder !== 'string') throw new Error('Choose the game folder again');
  lang = languages.has(lang) ? lang : settingsJS.load().achievement.lang;
  const plan = await addGame.planAddGame(folder);
  const appid = plan.appid || addGame.extractAppidFromUrl(manualAppid || '');
  if (!appid) return { needAppid: true, name: plan.name };
  if (!plan.achievements || !plan.achievements.length) return { noAchievements: true, appid, name: plan.name };
  pickedFolders.delete(contents);

  // Clean name from the Steam store API (reliable, keyless); artwork from the standard CDN
  // filenames resolved by App ID (AW builds the CDN URLs). Achievement list is the crack's.
  let name = plan.name;
  const img = {
    header: 'header.jpg',
    portrait: 'library_600x900.jpg',
    background: `https://store.akamai.steamstatic.com/images/storepagebackground/app/${appid}`,
  };
  try {
    const nodeFetch = require('node-fetch');
    const r = await nodeFetch(`https://store.steampowered.com/api/appdetails?appids=${appid}&filters=basic&cc=us`, { timeout: 8000 });
    const j = await r.json();
    if (j && j[appid] && j[appid].success && j[appid].data && j[appid].data.name) name = j[appid].data.name;
  } catch {}

  const awSchema = addGame.buildAwSchema({ appid, name, img, achievements: plan.achievements });
  await addGame.writeSchemaCache(appid, lang, awSchema, app.getPath('userData'));
  const stub = await addGame.createStub(appid, plan.emuPath, app.getPath('appData'));
  return { ok: true, appid, name, achievementCount: awSchema.achievement.total, alreadyPresent: stub.alreadyPresent };
});
