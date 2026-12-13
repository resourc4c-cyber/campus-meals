'use strict';
/**
 * Create an administrator on any database (including an empty production one).
 * Usage:  npm run create-admin -- "Full Name" email@example.com 'StrongPassw0rd'
 * The database and schema are created automatically if they don't exist yet.
 */
const S = require('../routes/schemas');
const { getDb } = require('./index');
const users = require('../services/users');

const [fullName, email, password] = process.argv.slice(2);
const parsed = S.userCreate.safeParse({ full_name: fullName, email, password, role: 'ADMIN', position: 'Administrator' });
if (!parsed.success || !password) {
  console.error('Usage: npm run create-admin -- "Full Name" email@example.com \'StrongPassw0rd\'');
  for (const i of parsed.success ? [] : parsed.error.issues) console.error(`  ${i.path.join('.')}: ${i.message}`);
  if (!password) console.error('  password: required (at least 8 characters with letters and a number)');
  process.exit(1);
}
const db = getDb();
try {
  const { user } = users.create(parsed.data, null, 'cli');
  console.log(`Administrator created: ${user.full_name} <${user.email}>. Sign in at the web app.`);
  // A brand-new database has no meal plan types, and students can't register without one.
  if (!db.prepare('SELECT COUNT(*) c FROM meal_plans').get().c) {
    db.prepare(`INSERT INTO meal_plans (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES
      ('FULL', 'Full board (lunch + dinner)', 1, 1, 30000), ('LUNCH', 'Lunch only', 1, 0, 18000), ('DINNER', 'Dinner only', 0, 1, 15000)`).run();
    console.log('Added default meal plans (Full board 30,000, Lunch only 18,000, Dinner only 15,000 RWF). Edit them under Payments → Meal plan types.');
  }
} catch (e) {
  console.error(`Could not create the administrator: ${e.message}`);
  process.exit(1);
}
