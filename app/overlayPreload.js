'use strict';
const { contextBridge, ipcRenderer, webFrame } = require('electron');

if (process.isMainFrame && location.protocol === 'file:') {
  const listen = channel => callback => {
    if (typeof callback === 'function') ipcRenderer.on(channel, (_event, data) => callback(data));
  };
  const onNotification = listen('show-notification');
  const closeNotificationWindow = () => ipcRenderer.send('close-notification-window');
  ipcRenderer.on('set-window-scale', (_event, scale) => {
    if (Number.isFinite(scale) && scale > 0) webFrame.setZoomFactor(scale);
  });

  contextBridge.exposeInMainWorld('api', {
    onNotification,
    closeNotificationWindow,
    onAnimationScale: callback => ipcRenderer.on('set-animation-scale', (_event, scale) => callback(null, scale)),
    onOverlay: listen('show-overlay'),
    onProgress: listen('show-progress'),
    onProgressUpdate: listen('show-progress'),
    onRefreshAchievementsTable: listen('refresh-achievements-table'),
    onPlaytime: listen('show-playtime'),
    onCloseAnimation: listen('start-close-animation'),
    closePlaytime: () => ipcRenderer.send('close-playtime-window'),
    fetchIcon: (icon, appid) => ipcRenderer.invoke('fetch-icon', icon, appid),
  });
}
