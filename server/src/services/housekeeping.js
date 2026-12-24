'use strict';
const { getSystemDb, getOrganizationDb, runWithDatabase } = require('../db');
const payments = require('./payments');
const notifications = require('./notifications');

let housekeepingRunning = false;

async function housekeeping() {
  if (housekeepingRunning) return { skipped: true, organizations: 0, failed: 0 };
  housekeepingRunning = true;
  let failed = 0;
  try {
    const activeOrganizations = await getSystemDb().all('SELECT * FROM organizations WHERE is_active ORDER BY created_at, id');
    for (const organization of activeOrganizations) {
      try {
        await runWithDatabase(getOrganizationDb(organization), { organization, platform: false }, async () => {
          const now = new Date();
          const changed = await payments.refreshStatuses(now);
          const reminders = await notifications.runReminders(now);
          if (changed || reminders.due || reminders.overdue || reminders.expiring) {
            console.log(`[jobs:${organization.slug}] statuses updated: ${changed}; reminders due=${reminders.due} overdue=${reminders.overdue} expiring=${reminders.expiring}`);
          }
        });
      } catch (error) {
        failed += 1;
        console.error(`[jobs:${organization.slug}] failed: ${error.message}`);
      }
    }
    return { skipped: false, organizations: activeOrganizations.length, failed };
  } finally {
    housekeepingRunning = false;
  }
}

module.exports = housekeeping;
