'use strict';

module.exports = function parseCachedSteamSchema(text) {
  const game = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (game && (!game.img || typeof game.img !== 'object' || Array.isArray(game.img))) game.img = {};
  return game;
};
