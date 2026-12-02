'use strict';

const { ipcRenderer } = require('electron');

const template = `
    
    <link rel="stylesheet" href="../resources/css/normalize.css" type="text/css"/>
    <link rel="stylesheet" href="../resources/css/fontawesome.css" type="text/css"/>
    <link rel="stylesheet" href="../resources/css/common.css" type="text/css" />
    <link rel="stylesheet" href="../resources/css/titlebar.css" type="text/css" />

    <div class="sf-indicator">
    <ul id="watchdog-status" class="sf-indicator"><span class="status-dot status-orange"></span><span class="status-text">Checking watchdog status...</span> <span id="start-watchdog"></span></ul>
    </div>
    <ul>
      <li id="btn-close"><i class="fas fa-times"></i></li>
      <li id="btn-maximize"><i class="far fa-window-maximize"></i></li>
      <li id="btn-settings"><i class="fas fa-cog"></i></li>
      <li id="btn-minimize"><i class="far fa-window-minimize"></i></li>
    </ul>
`;

module.exports = function mountTitleBar(host) {
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = template;
  const button = (name) => shadow.getElementById(name);
  for (const [id, channel] of [['btn-close', 'win-close'], ['btn-maximize', 'win-maximize'], ['btn-minimize', 'win-minimize'], ['start-watchdog', 'start-watchdog']]) {
    button(id).addEventListener('click', () => ipcRenderer.invoke(channel));
  }
  button('btn-settings').addEventListener('click', () => host.dispatchEvent(new CustomEvent('open-settings')));
  Object.defineProperty(host, 'inSettings', {
    get: () => host.hasAttribute('insettings'),
    set(on) {
      host.toggleAttribute('insettings', on);
      for (const id of ['btn-settings', 'start-watchdog']) button(id).style.pointerEvents = on ? 'none' : 'initial';
    },
  });
  for (const [id, channel] of [['btn-minimize', 'win-isMinimizable'], ['btn-maximize', 'win-isMaximizable']]) {
    ipcRenderer.invoke(channel).then(enabled => { button(id).style.display = enabled ? 'inline-block' : 'none'; });
  }
};
