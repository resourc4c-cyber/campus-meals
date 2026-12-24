'use strict';
// SQLite -> PostgreSQL importer. Builds a legacy installation in a temp folder (never touches real data).
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { teardown, SCHEMA_PREFIX } = require('./helpers');
const dbm = require('../src/db');
const { getPool } = require('../src/db/connection');
const { importFromDirectory } = require('../src/db/import-sqlite');

const LEGACY_SCHEMA = fs.readFileSync(path.join(__dirname, 'fixtures/legacy-sqlite-schema.sql'), 'utf8');
const ORG_KEY = '0a1b2c3d-1111-4222-8333-444455556666';
const GHOST_KEY = '0a1b2c3d-9999-4222-8333-444455556666';
const open = [];
const schemasWithPrefix = async () => (await getPool().query('SELECT nspname FROM pg_namespace WHERE starts_with(nspname, $1)', [SCHEMA_PREFIX])).rows.map((r) => r.nspname);

/** A legacy database in WAL mode whose data is deliberately left in the -wal file, like a running server leaves it. */
function legacyDb(file, { enforceForeignKeys = true } = {}) {
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: enforceForeignKeys });
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA wal_autocheckpoint = 0');
  db.exec(LEGACY_SCHEMA);
  if (!enforceForeignKeys) db.exec('PRAGMA foreign_keys = OFF'); // the schema file switches them on
  db.exec('ALTER TABLE users ADD COLUMN custom_role_id INTEGER REFERENCES custom_roles(id)');
  db.exec(`INSERT INTO roles (id, name) VALUES (1,'ADMIN'), (2,'STAFF'), (3,'STUDENT')`);
  open.push(db);
  return db;
}
const ins = (db, sql, ...args) => db.prepare(sql).run(...args);

function tenantData(db, tag, { orphan = false } = {}) {
  ins(db, `INSERT OR IGNORE INTO settings (key, value) VALUES ('institution_name', ?)`, JSON.stringify(`${tag} Dining`));
  ins(db, `INSERT INTO users (id, public_id, email, password_hash, role_id, full_name) VALUES (10, ?, ?, 'hash-admin', 1, 'Admin')`, `USR-${tag}-a`, `Admin@${tag}.RW`);
  ins(db, `INSERT INTO users (id, public_id, email, password_hash, role_id, full_name) VALUES (20, ?, ?, 'hash-stu', 3, 'Stu Dent')`, `USR-${tag}-s`, `stu@${tag}.rw`);
  ins(db, `INSERT INTO staff (user_id, staff_number, position) VALUES (10, ?, 'Admin')`, `ADM-${tag}`);
  ins(db, `INSERT INTO meal_plans (id, code, name, includes_lunch, includes_dinner, monthly_fee, is_active) VALUES (5, 'FULL', 'Full', 1, 1, 30000, 1), (9, 'LUNCH', 'Lunch', 1, 0, 18000, 0)`);
  ins(db, `INSERT INTO students (id, internal_id, user_id, student_number, full_name, phone, email, gender, faculty, program, year_of_study, registration_date, meal_plan_id, status)
    VALUES (7, ?, ?, ?, 'Stu Dent', '+250788000001', ?, 'FEMALE', 'Science', 'CS', 2, '2026-09-01', 5, 'ACTIVE')`, `STU-${tag}`, orphan ? 999 : 20, `2025${tag}001`, `stu@${tag}.rw`);
  ins(db, `INSERT INTO payment_plans (id, month, title, due_date, grace_days) VALUES (3, '2026-09', 'September 2026', '2026-09-05', 5)`);
  ins(db, `INSERT INTO subscriptions (id, student_id, payment_plan_id, meal_plan_id, amount_due, amount_paid, status) VALUES (4, 7, 3, 5, 30000, 30000, 'PAID')`);
  ins(db, `INSERT INTO payments (id, subscription_id, student_id, amount, method, reference, paid_on, recorded_by) VALUES (6, 4, 7, 30000, 'CASH', ?, '2026-09-03', 10)`, `Rcpt-${tag}-1`);
  ins(db, `INSERT INTO qr_tokens (id, student_id, token_hash, token_enc, token_hint) VALUES (2, 7, ?, 'enc', 'abc123')`, `hash-${tag}`);
  ins(db, `INSERT INTO meal_records (id, student_id, meal_date, meal_type, served_at, staff_user_id, qr_token_id) VALUES (8, 7, '2026-09-08', 'LUNCH', '2026-09-08T10:15:00.000Z', 10, 2)`);
  ins(db, `INSERT INTO attendance (student_id, attend_date, first_seen_at, last_seen_at, lunch_served, dinner_served) VALUES (7, '2026-09-08', '2026-09-08T10:15:00.000Z', '2026-09-08T10:15:00.000Z', 1, 0)`);
  ins(db, `INSERT INTO audit_logs (id, user_id, user_label, action, entity_type, entity_id, old_values, new_values, created_at) VALUES
    (7, 10, 'Admin', 'PAYMENT_RECORDED', 'payment', '6', NULL, '{"amount":30000,"note":"it''s \\"quoted\\""}', '2026-09-03T08:00:00.000Z'),
    (12, 10, 'Admin', 'MEAL_SCAN', 'student', '7', NULL, NULL, '2026-09-08T10:15:00.000Z')`);
  ins(db, `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, 10, '2099-01-01T00:00:00.000Z')`, `sess-${tag}`);
}

function buildLegacy(dir, { orphan = false, ghostOrg = false } = {}) {
  fs.mkdirSync(path.join(dir, 'organizations'), { recursive: true });
  const def = legacyDb(path.join(dir, 'campus-meals.db'));
  tenantData(def, 'def');
  const org = legacyDb(path.join(dir, 'organizations', `${ORG_KEY}.db`), { enforceForeignKeys: !orphan });
  tenantData(org, 'org', { orphan });
  const plat = legacyDb(path.join(dir, 'campus-meals.db.platform'));
  ins(plat, `INSERT INTO users (id, public_id, email, password_hash, role_id, full_name) VALUES (1, 'PLATFORM-1', 'platform@x.rw', 'hash-plat', 1, 'Platform Admin')`);
  ins(plat, `INSERT INTO organizations (id, slug, name, db_key, is_active) VALUES ('default', 'default', 'Legacy Default Name', 'default', 1)`);
  ins(plat, `INSERT INTO organizations (id, slug, name, db_key, is_active) VALUES ('org-1', 'legacy-org', 'Legacy Org', ?, 1)`, ORG_KEY);
  if (ghostOrg) ins(plat, `INSERT INTO organizations (id, slug, name, db_key, is_active) VALUES ('ghost', 'ghost-org', 'Ghost', ?, 1)`, GHOST_KEY);
  ins(plat, `INSERT INTO session_routes (token_hash, org_id) VALUES ('sess-org', 'org-1'), ('sess-def', 'default')`);
  ins(plat, `INSERT INTO platform_audit_logs (id, user_id, user_label, action, org_id, details) VALUES (4, 1, 'Platform Admin', 'ORGANIZATION_CREATED', 'org-1', '{}')`);
}

const hashTree = (dir) => {
  const out = {};
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out[path.relative(dir, p)] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') + `:${fs.statSync(p).size}`;
    }
  }(dir));
  return out;
};

after(async () => {
  for (const db of open) { try { db.close(); } catch { /* ok */ } }
  await teardown();
});

describe('SQLite to PostgreSQL import', () => {
  const roots = [];
  const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-legacy-')); roots.push(d); return d; };
  after(() => roots.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

  test('dry run reports what exists, warns about a missing organization file, and writes nothing anywhere', async () => {
    const dir = tmp(); buildLegacy(dir, { ghostOrg: true });
    assert.ok(fs.statSync(path.join(dir, 'campus-meals.db-wal')).size > 0, 'fixture keeps its data in the -wal file, like production');
    const before = hashTree(dir);
    const r = await importFromDirectory({ dataDir: dir, apply: false });
    assert.equal(r.dryRun, true);
    const counts = Object.fromEntries(r.summary.find((s) => s.unit === 'default organization').tables);
    assert.equal(counts.users, 2); assert.equal(counts.audit_logs, 2); assert.equal(counts.payments, 1);
    assert.ok(r.warnings.some((w) => /ghost-org.*missing/.test(w)));
    assert.deepEqual(hashTree(dir), before, 'source files are byte-for-byte unchanged');
    assert.deepEqual(await schemasWithPrefix(), [], 'a dry run creates nothing in PostgreSQL');
  });

  test('a failing import rolls back completely (no partial data, no orphan organization schema)', async () => {
    const dir = tmp(); buildLegacy(dir, { orphan: true }); // org student points at a user that does not exist
    await assert.rejects(() => importFromDirectory({ dataDir: dir, apply: true }), { code: '23503' });
    const def = dbm.getDefaultDb();
    assert.equal((await def.get('SELECT COUNT(*) c FROM users')).c, 0, 'default organization stayed empty');
    assert.equal((await dbm.getSystemDb().get("SELECT COUNT(*) c FROM organizations WHERE id <> 'default'")).c, 0);
    assert.ok(!(await schemasWithPrefix()).some((s) => s.includes('0a1b2c3d')), 'organization schema was rolled back');
  });

  test('a good import keeps ids, case, JSON and audit history, and numbering continues afterwards', async () => {
    const dir = tmp(); buildLegacy(dir);
    const before = hashTree(dir);
    const r = await importFromDirectory({ dataDir: dir, apply: true });
    assert.equal(r.dryRun, false);
    assert.deepEqual(hashTree(dir), before, 'importing leaves the SQLite files untouched');

    const def = dbm.getDefaultDb();
    assert.equal((await def.get('SELECT COUNT(*) c FROM users')).c, 2);
    assert.equal((await def.get('SELECT email FROM users WHERE id = 10')).email, 'Admin@def.RW', 'original case is kept');
    assert.equal((await def.get('SELECT COUNT(*) c FROM users WHERE lower(email) = lower(?)', ['ADMIN@DEF.RW'])).c, 1, 'but lookups ignore case');
    assert.equal((await def.get('SELECT id FROM students')).id, 7);
    assert.equal((await def.get('SELECT lunch_served, dinner_served FROM attendance')).lunch_served, 1);
    assert.equal((await def.get('SELECT is_active FROM meal_plans WHERE id = 9')).is_active, 0);
    assert.equal((await def.get("SELECT value FROM settings WHERE key = 'institution_name'")).value, '"def Dining"', 'customised setting replaced the default');
    assert.equal((await def.get("SELECT COUNT(*) c FROM settings WHERE key = 'timezone'")).c, 1, 'untouched defaults remain');
    const audit = await def.all('SELECT id, new_values, created_at FROM audit_logs ORDER BY id');
    assert.deepEqual(audit.map((a) => a.id), [7, 12]);
    assert.deepEqual(JSON.parse(audit[0].new_values), { amount: 30000, note: 'it\'s "quoted"' });
    assert.equal(audit[0].created_at, '2026-09-03T08:00:00.000Z');

    // Numbering continues from the highest imported id, not from 1.
    assert.equal((await def.get(`INSERT INTO audit_logs (action) VALUES ('AFTER_IMPORT') RETURNING id`)).id, 13);
    assert.equal((await def.get(`INSERT INTO meal_plans (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES ('NEW','New',TRUE,TRUE,1) RETURNING id`)).id, 10);
    // The database rules still apply to imported data.
    await assert.rejects(() => def.run(`INSERT INTO users (public_id, email, password_hash, role_id, full_name) VALUES ('x', 'ADMIN@DEF.rw', 'h', 1, 'dup')`), { code: '23505' });

    const registry = dbm.getSystemDb();
    const orgRow = await registry.get("SELECT * FROM organizations WHERE slug = 'legacy-org'");
    assert.equal(orgRow.db_key, ORG_KEY);
    assert.equal((await registry.get("SELECT name FROM organizations WHERE id = 'default'")).name, 'Legacy Default Name');
    assert.equal((await registry.get('SELECT COUNT(*) c FROM session_routes')).c, 2);
    assert.equal((await registry.get('SELECT COUNT(*) c FROM platform_audit_logs')).c, 1);
    assert.equal((await registry.get("SELECT email FROM users WHERE id = 1")).email, 'platform@x.rw');

    const tenant = dbm.getOrganizationDb(orgRow);
    assert.equal(tenant.schema, `${SCHEMA_PREFIX}org_0a1b2c3d111142228333444455556666`);
    assert.equal((await tenant.get('SELECT COUNT(*) c FROM students')).c, 1);
    assert.equal((await tenant.get('SELECT email FROM users WHERE id = 10')).email, 'Admin@org.RW');
    assert.equal((await tenant.get("SELECT value FROM settings WHERE key = 'institution_name'")).value, '"org Dining"');
    assert.equal((await tenant.get('SELECT COUNT(*) c FROM meal_records')).c, 1);
    assert.equal((await def.get("SELECT COUNT(*) c FROM students WHERE email LIKE '%@org.rw'")).c, 0, 'tenants did not bleed into each other');
  });

  test('importing again is refused because the target already has data, and changes nothing', async () => {
    const dir = tmp(); buildLegacy(dir);
    const def = dbm.getDefaultDb();
    const before = (await def.get('SELECT COUNT(*) c FROM audit_logs')).c;
    await assert.rejects(() => importFromDirectory({ dataDir: dir, apply: true }), /already contains data/);
    assert.equal((await def.get('SELECT COUNT(*) c FROM audit_logs')).c, before);
  });
});
