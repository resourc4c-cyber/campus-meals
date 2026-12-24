'use strict';
const { initDatabase } = require('../server/src/db');
const { createApp } = require('../server/src/app');

const app = createApp();
let databaseReady;

module.exports = async function handler(req, res) {
  if (!databaseReady) {
    databaseReady = initDatabase().catch((error) => {
      databaseReady = null;
      throw error;
    });
  }
  await databaseReady;
  return app(req, res);
};
