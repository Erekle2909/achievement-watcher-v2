'use strict';
const { template } = require('./template.js');
const { getAvatar } = require('./avatar.js');
const { selectFileDialog } = require('./selectFileDialog.js');
const { contextMenu } = require('./contextMenu.js');

module.exports = function mountAvatar(host) {
  host.attachShadow({ mode: 'open' }).innerHTML = template;
  host.steamUsers = [];
  host.update = () => getAvatar().then(avatar => { host.style.background = 'url(' + JSON.stringify(avatar) + ')'; }).catch(() => {});
  host.addEventListener('click', selectFileDialog.bind(host));
  host.addEventListener('contextmenu', contextMenu.bind(host));
  host.classList.toggle('round', localStorage.avatarSquared !== 'true');
  host.update();
};
