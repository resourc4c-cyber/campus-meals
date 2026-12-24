'use strict';
/**
 * Create an administrator in the default organization (works on an empty production database).
 * Usage:  npm run create-admin -- "Full Name" email@example.com 'StrongPassw0rd'
 * Reads DATABASE_URL from the environment. Pending migrations are applied first (additive only).
 * The password is taken from the command line: prefer running this in a private shell.
 */
const S = require('../routes/schemas');
const { getDefaultDb, initDatabase, closeDb } = require('./index');
const { describeConnectionError } = require('./connection');
const { DEFAULT_MEAL_PLANS } = require('./defaults');
const users = require('../services/users');

async function main() {
  const [fullName, email, password] = process.argv.slice(2);
  const parsed = S.userCreate.safeParse({ full_name: fullName, email, password, role: 'ADMIN', position: 'Administrator' });
  if (!parsed.success || !password) {
    console.error('Usage: npm run create-admin -- "Full Name" email@example.com \'StrongPassw0rd\'');
    for (const i of parsed.success ? [] : parsed.error.issues) console.error(`  ${i.path.join('.')}: ${i.message}`);
    if (!password) console.error('  password: required (at least 8 characters with letters and a number)');
    process.exitCode = 1;
    return;
  }
  await initDatabase();
  const db = getDefaultDb();
  const { user } = await users.create(parsed.data, null, 'cli');
  console.log(`Administrator created: ${user.full_name} <${user.email}>. Sign in at the web app.`);
  // A brand-new database has no meal plan types, and students can't register without one.
  if (!(await db.get('SELECT COUNT(*) c FROM meal_plans')).c) {
    for (const [code, name, lunch, dinner, fee] of DEFAULT_MEAL_PLANS) {
      await db.run('INSERT INTO meal_plans (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES (?, ?, ?, ?, ?)', [code, name, lunch, dinner, fee]);
    }
    console.log('Added default meal plans (Full board 30,000, Lunch only 18,000, Dinner only 15,000 RWF). Edit them under Payments → Meal plan types.');
  }
}

main()
  .catch((e) => {
    console.error(`Could not create the administrator: ${e.message}`);
    if (e.code) console.error(describeConnectionError(e));
    process.exitCode = 1;
  })
  .finally(() => closeDb());
