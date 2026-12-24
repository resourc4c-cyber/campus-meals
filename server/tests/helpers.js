'use strict';
process.env.NODE_ENV = 'test';
// Tests must never send real email/SMS, whatever a developer's server/.env says. dotenv does not override
// variables that are already defined (even as empty strings), so blank them before the config is loaded.
process.env.NOTIFY_MODE = 'mock';
for (const key of ['SMTP_URL', 'SMTP_USER', 'SMTP_PASS', 'SMS_API_KEY']) process.env[key] = '';
process.env.DB_SCHEMA_PREFIX = `cmt${require('crypto').randomBytes(4).toString('hex')}_`;
// The scenario below spans simulated weeks; sessions get a long life so clients stay signed in.
// Session expiry itself is tested explicitly in system.test.js.
process.env.SESSION_HOURS = process.env.SESSION_HOURS || '8760';
const request = require('supertest');
const { createApp } = require('../src/app');
const { getDb, initDatabase, closeDb } = require('../src/db');
const { getPool } = require('../src/db/connection');
const { quoteIdent } = require('../src/db/identifiers');
const { hashPassword } = require('../src/utils/crypto');

// Kigali is UTC+2 year-round. These helpers turn "campus local" times into instants.
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+02:00`).toISOString();

/** Every test process gets its own schema prefix, so runs never see each other's (or real) data. */
const SCHEMA_PREFIX = process.env.DB_SCHEMA_PREFIX;

async function setup() {
  const app = createApp();
  await initDatabase();            // creates the platform and default-organization schemas
  const db = getDb();
  const mk = async (email, pwd, role, name) => (await db.get(`INSERT INTO users (public_id, email, password_hash, role_id, full_name) VALUES (?, ?, ?, ?, ?) RETURNING id`,
    [`USR-${email}`, email, hashPassword(pwd), role, name])).id;
  const adminId = await mk('admin@test.rw', 'Admin@2026', 1, 'Test Admin');
  const staffId = await mk('staff@test.rw', 'Staff@2026', 2, 'Test Staff');
  await db.run(`INSERT INTO staff (user_id, staff_number, position, location) VALUES (?, 'ADM-1', 'Admin', 'Main Cafeteria'), (?, 'STF-1', 'Scanner', 'Main Cafeteria')`, [adminId, staffId]);
  await db.run(`INSERT INTO meal_plans (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES
    ('FULL','Full board',TRUE,TRUE,30000), ('LUNCH','Lunch only',TRUE,FALSE,18000), ('DINNER','Dinner only',FALSE,TRUE,15000)`);
  return { app, db };
}

/**
 * Drop ONLY the schemas this test process created (names starting with its random prefix),
 * then close the pool. The prefix shape is re-checked so a bad value can never match real schemas.
 */
async function teardown() {
  if (/^cmt[0-9a-f]{8}_$/.test(SCHEMA_PREFIX || '')) {
    const pool = getPool();
    const { rows } = await pool.query('SELECT nspname FROM pg_namespace WHERE starts_with(nspname, $1)', [SCHEMA_PREFIX]);
    for (const { nspname } of rows) await pool.query(`DROP SCHEMA IF EXISTS ${quoteIdent(nspname)} CASCADE`);
  }
  await closeDb();
}

/** A logged-in client with a fixed clock. */
function client(app, now) {
  const agent = request.agent(app);
  const state = { now };
  const wrap = (method) => (url) => {
    const r = agent[method](url).set('X-Requested-With', 'campus-meals');
    return state.now ? r.set('X-Test-Now', state.now) : r;
  };
  return {
    agent,
    setNow: (n) => { state.now = n; },
    get: wrap('get'), post: wrap('post'), patch: wrap('patch'), del: wrap('delete'),
    async login(email, password, organization_slug) {
      const res = await this.post('/api/auth/login').send({ email, password, organization_slug });
      if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
      return res;
    },
  };
}

module.exports = { setup, teardown, client, at, request, SCHEMA_PREFIX };
