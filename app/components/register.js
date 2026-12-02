'use strict';
module.exports = () => {
  require('./titleBar/titleBar.js')(document.querySelector('title-bar'));
  require('./userAvatar/index.js')(document.querySelector('user-avatar'));
};
