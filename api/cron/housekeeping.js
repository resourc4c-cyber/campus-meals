'use strict';
const { timingSafeEqual } = require('crypto');
const { initDatabase } = require('../../server/src/db');
const housekeeping = require('../../server/src/services/housekeeping');

let databaseReady;

function authorized(req) {
  const secret = process.env.CRON_SECRET;
  const provided = req.headers.authorization || '';
  if (!secret) return false;
  const expected = `Bearer ${secret}`;
  const providedBuffer = Buffer.from(provided);
  const expectedBuffer = Buffer.from(expected);
  return providedBuffer.length === expectedBuffer.length && timingSafeEqual(providedBuffer, expectedBuffer);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed.' });
  if (!authorized(req)) return res.status(401).json({ error: 'Unauthorized.' });

  try {
    if (!databaseReady) {
      databaseReady = initDatabase().catch((error) => {
        databaseReady = null;
        throw error;
      });
    }
    await databaseReady;
    const result = await housekeeping();
    if (result.failed) return res.status(500).json({ error: 'Housekeeping failed for one or more organizations.' });
    return res.status(200).json(result);
  } catch (error) {
    console.error(`[cron:housekeeping] failed: ${error.message}`);
    return res.status(500).json({ error: 'Housekeeping failed.' });
  }
};
