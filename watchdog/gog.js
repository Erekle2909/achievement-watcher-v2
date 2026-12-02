'use strict';

const readSchema = require('./schemaCache.js');

module.exports.loadGogData = (appID, binary = null, onMissing) => readSchema('gog', appID, 'english', onMissing);
