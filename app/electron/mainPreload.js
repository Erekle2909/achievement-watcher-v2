'use strict';
const path = require('path');
const { ipcRenderer } = require('electron');
const { pathToFileURL } = require('url');
const appPath = path.resolve(__dirname, '..');

// The library's DOM controllers live only in Electron's isolated preload world.
// The document itself runs no scripts and receives no Node, remote or IPC bridge.
if (process.isMainFrame && location.href === pathToFileURL(path.join(appPath, 'view/app.html')).href) {
  window.addEventListener('DOMContentLoaded', () => {
    try {
      const $ = require('../ui/lib/jquery-3.3.1.min.js');
      Object.assign(window, { $, jQuery: $, path, appPath, remote: require('@electron/remote'), ipcRenderer });
      require('../components/register.js')();
      require('../ui/motion.js');
      require('../ui/search.js');
      Object.assign(window, require('../ui/sort.js'), require('../ui/game.js'), require('../ui/refresh.js'));
      Object.assign(window, require('../app.js'));
      require('../ui/settings.js');
      require('../components/gameTile/dll-badge.js');
      require('../ui/firstRunWizard.js');
      require('../ui/dllPanel.js');
      require('../ui/archive.js');
      require('../ui/addGame.js');
      document.querySelectorAll('.section-header').forEach((header) => {
        header.addEventListener('click', () => {
          let next = header.nextElementSibling;
          header.querySelector('.toggle-arrow')?.classList.toggle('collapsed');
          if (next?.classList.contains('info')) {
            next.classList.toggle('collapsed');
            next = next.nextElementSibling;
          }
          if (next?.classList.contains('section-content')) next.classList.toggle('collapsed');
        });
      });
      ipcRenderer.send('components-loaded');
    } catch (err) {
      console.error('Library initialization failed', err);
      document.body.textContent = 'Achievement Watcher could not initialize the library. ' + err.message;
      ipcRenderer.send('components-loaded');
    }
  }, { once: true });
}
