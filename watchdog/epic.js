'use strict';

const readSchema = require('./schemaCache.js');

module.exports.loadEpicData = (appID, binary = null, onMissing) => readSchema('epic', appID, 'english', onMissing);
