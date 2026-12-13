'use strict';
const config = require('./config/env');
const { getDb, getSystemDb, getOrganizationDb, runWithDatabase } = require('./db');
const { createApp } = require('./app');
const payments = require('./services/payments');
const notifications = require('./services/notifications');

getDb();
getSystemDb();
const app = createApp();

function housekeeping() {
  const activeOrganizations = getSystemDb().prepare('SELECT * FROM organizations WHERE is_active = 1').all();
  for (const organization of activeOrganizations) {
    try {
      runWithDatabase(getOrganizationDb(organization), { organization, platform: false }, () => {
        const now = new Date();
        const changed = payments.refreshStatuses(now);
        const r = notifications.runReminders(now);
        if (changed || r.due || r.overdue || r.expiring) {
          console.log(`[jobs:${organization.slug}] statuses updated: ${changed}; reminders due=${r.due} overdue=${r.overdue} expiring=${r.expiring}`);
        }
      });
    } catch (e) {
      console.error(`[jobs:${organization.slug}] failed`, e);
    }
  }
}
housekeeping();
setInterval(housekeeping, 60 * 60 * 1000).unref();

app.listen(config.port, () => {
  console.log(`\n  Campus Meals API running on http://localhost:${config.port}`);
  console.log(`  Database: ${config.dbPath}`);
  console.log(`  Notifications: ${config.notifyMode} mode\n`);
});
