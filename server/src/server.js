'use strict';
const config = require('./config/env');
const { initDatabase, closeDb, describeTarget } = require('./db');
const { describeConnectionError } = require('./db/connection');
const { createApp } = require('./app');
const housekeeping = require('./services/housekeeping');

async function main() {
  const migrated = await initDatabase();
  if (migrated) {
    for (const r of migrated) if (r.applied.length) console.log(`[db] ${r.schema}: applied ${r.applied.join(', ')}`);
  }
  const app = createApp();

  await housekeeping();
  const timer = setInterval(housekeeping, 60 * 60 * 1000);
  timer.unref();

  const server = app.listen(config.port, () => {
    console.log(`\n  Campus Meals API running on http://localhost:${config.port}`);
    console.log(`  Database: PostgreSQL at ${describeTarget()}`);
    console.log(`  Notifications: ${config.notifyMode} mode\n`);
  });

  let closing = false;
  const shutdown = (signal) => {
    if (closing) return;
    closing = true;
    console.log(`${signal} received: shutting down`);
    clearInterval(timer);
    server.close(async () => {
      await closeDb().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch(async (error) => {
  // Never print the connection URL or password: only the message and a plain-language hint.
  console.error(`Could not start: ${error.message}`);
  console.error(describeConnectionError(error));
  await closeDb().catch(() => {});
  process.exit(1);
});
