'use strict';
process.env.NODE_ENV = 'test';
// The scenario below spans simulated weeks; sessions get a long life so clients stay signed in.
// Session expiry itself is tested explicitly in system.test.js.
process.env.SESSION_HOURS = process.env.SESSION_HOURS || '8760';
const request = require('supertest');
const { createApp } = require('../src/app');
const { getDb } = require('../src/db');
const { hashPassword } = require('../src/utils/crypto');

// Kigali is UTC+2 year-round. These helpers turn "campus local" times into instants.
const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+02:00`).toISOString();

function setup() {
  const app = createApp();
  const db = getDb();
  const mk = (email, pwd, role, name) => Number(db.prepare(`INSERT INTO users (public_id, email, password_hash, role_id, full_name) VALUES (?, ?, ?, ?, ?)`)
    .run(`USR-${email}`, email, hashPassword(pwd), role, name).lastInsertRowid);
  const adminId = mk('admin@test.rw', 'Admin@2026', 1, 'Test Admin');
  const staffId = mk('staff@test.rw', 'Staff@2026', 2, 'Test Staff');
  db.prepare(`INSERT INTO staff (user_id, staff_number, position, location) VALUES (?, 'ADM-1', 'Admin', 'Main Cafeteria'), (?, 'STF-1', 'Scanner', 'Main Cafeteria')`).run(adminId, staffId);
  db.prepare(`INSERT INTO meal_plans (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES
    ('FULL','Full board',1,1,30000), ('LUNCH','Lunch only',1,0,18000), ('DINNER','Dinner only',0,1,15000)`).run();
  return { app, db };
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

module.exports = { setup, client, at, request };
