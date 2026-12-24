'use strict';
// PostgreSQL-specific behaviour: migrations, transactions, tenant isolation, concurrency.
// Needs TEST_DATABASE_URL (a scratch database, never the real one). Each run uses its own schemas
// and removes only those.
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const zlib = require('zlib');
const { setup, teardown, client, at, SCHEMA_PREFIX } = require('./helpers');
const dbm = require('../src/db');
const migrate = require('../src/db/migrate');
const { getPool } = require('../src/db/connection');
const organizations = require('../src/services/organizations');
const backups = require('../src/services/backups');
const payments = require('../src/services/payments');
const { totpCode, hashPassword } = require('../src/utils/crypto');

const { getDb, getSystemDb, getOrganizationDb } = dbm;
const T = { early: at('2026-09-03', '10:00'), lunch: at('2026-09-08', '12:15') };
let app; let db; let admin; let staff;
const student = (n, extra = {}) => ({
  full_name: `Student ${n}`, student_number: `2025CS${String(n).padStart(3, '0')}`, phone: `+25078800${String(n).padStart(4, '0')}`,
  email: `student${n}@test.rw`, gender: 'FEMALE', faculty: 'Science & Technology', program: 'BSc Computer Science',
  year_of_study: 2, meal_plan_id: 1, ...extra,
});
const schemasWithPrefix = async () => (await getPool().query('SELECT nspname FROM pg_namespace WHERE starts_with(nspname, $1) ORDER BY 1', [SCHEMA_PREFIX])).rows.map((r) => r.nspname);

after(teardown);
before(async () => {
  ({ app, db } = await setup());
  admin = client(app, T.early); await admin.login('admin@test.rw', 'Admin@2026');
  staff = client(app, T.lunch); await staff.login('staff@test.rw', 'Staff@2026');
  const plan = await admin.post('/api/admin/payment-plans').send({ month: '2026-09', due_date: '2026-09-05', grace_days: 5 });
  assert.equal(plan.status, 201);
});

/** Register an approved student; optionally pay in full (which activates the account and issues the QR code). */
async function makeStudent(n, { pay = true } = {}) {
  const created = await admin.post('/api/admin/students').send(student(n));
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const id = created.body.student.id;
  if (pay) {
    admin.setNow(T.early);
    const r = await admin.post('/api/admin/payments').send({ student_id: id, month: '2026-09', amount: 30000, method: 'CASH', paid_on: '2026-09-03' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  return id;
}
async function qrOf(id) {
  admin.setNow(T.lunch);
  const r = await admin.get(`/api/admin/students/${id}/qr`);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.payload;
}

describe('Schemas and migrations', () => {
  test('the test run is hermetic: notifications are mocked and no email/SMS provider is configured', () => {
    const notifications = require('../src/services/notifications');
    assert.equal(require('../src/config/env').notifyMode, 'mock');
    assert.equal(notifications.providers.EMAIL.configured(), false);
    assert.equal(notifications.providers.SMS.configured(), false);
  });
  test('platform registry and default organization live in their own schemas', async () => {
    assert.equal(getSystemDb().schema, `${SCHEMA_PREFIX}platform`);
    assert.equal(getDb().schema, `${SCHEMA_PREFIX}org_default`);
    const tables = async (schema) => (await getPool().query(`SELECT table_name FROM information_schema.tables WHERE table_schema = $1`, [schema])).rows.map((r) => r.table_name);
    const platform = await tables(`${SCHEMA_PREFIX}platform`);
    const def = await tables(`${SCHEMA_PREFIX}org_default`);
    for (const t of ['organizations', 'session_routes', 'platform_audit_logs', 'users', 'sessions']) assert.ok(platform.includes(t), `platform has ${t}`);
    for (const t of ['organizations', 'session_routes', 'platform_audit_logs']) assert.ok(!def.includes(t), `organization schema must not carry registry table ${t}`);
    for (const t of ['students', 'payments', 'meal_records', 'audit_logs', 'settings']) assert.ok(def.includes(t));
  });
  test('running the migrations again is a no-op and never touches existing rows', async () => {
    const before = (await db.get('SELECT COUNT(*) c FROM users')).c;
    const second = await migrate.migrateAll();
    assert.ok(second.every((r) => r.applied.length === 0), JSON.stringify(second));
    assert.equal((await db.get('SELECT COUNT(*) c FROM users')).c, before);
    assert.equal((await db.get('SELECT COUNT(*) c FROM schema_migrations')).c, 1);
  });
  test('concurrent migrators (several servers starting at once) do not conflict', async () => {
    const results = await Promise.all([1, 2, 3, 4].map(() => migrate.migrateAll()));
    for (const r of results) assert.ok(r.every((x) => x.applied.length === 0));
  });
  test('status is read-only, and a registered organization whose schema is missing is reported and then created', async () => {
    const dbKey = '11111111-2222-4333-8444-555555555555';
    await getSystemDb().run(`INSERT INTO organizations (id, slug, name, db_key) VALUES ('mig-test', 'mig-test', 'Mig Test', ?)`, [dbKey]);
    try {
      const report = await migrate.status();
      const missing = report.find((s) => s.schema === `${SCHEMA_PREFIX}org_11111111222243338444555555555555`);
      assert.ok(missing && missing.present === false && missing.pending.length === 1);
      assert.ok(!(await schemasWithPrefix()).includes(missing.schema), 'status must not create anything');
      await assert.rejects(() => migrate.assertUpToDate(), /not up to date/);
      await migrate.migrateAll();
      assert.ok((await schemasWithPrefix()).includes(missing.schema));
      await migrate.assertUpToDate();
    } finally {
      await getSystemDb().run("DELETE FROM organizations WHERE id = 'mig-test'");
      await getPool().query(`DROP SCHEMA IF EXISTS "${SCHEMA_PREFIX}org_11111111222243338444555555555555" CASCADE`);
    }
  });
});

describe('PostgreSQL SQL behaviour matches the SQLite version', () => {
  test('ids are integers, booleans are returned as 1/0 and counts as numbers', async () => {
    const plans = await admin.get('/api/admin/meal-plans');
    assert.equal(typeof plans.body.rows[0].id, 'number');
    assert.ok(plans.body.rows.every((p) => [0, 1].includes(p.includes_lunch) && [0, 1].includes(p.is_active)));
    assert.equal(typeof plans.body.rows[0].student_count, 'number');
    const row = await db.get('SELECT COUNT(*) c, SUM(1) s, ROUND(2 * 100.0 / 3, 1) r, TRUE AS t');
    assert.deepEqual(row, { c: row.c, s: 1, r: 66.7, t: 1 });
    assert.equal(typeof row.c, 'number');
  });
  test('timestamps default to ISO-8601 UTC text with milliseconds', async () => {
    const row = await db.get('SELECT created_at FROM users LIMIT 1');
    assert.match(row.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });
  test('emails, student numbers and references are unique and searchable ignoring case', async () => {
    const id = await makeStudent(31, { pay: false });
    const dupEmail = await admin.post('/api/admin/students').send(student(32, { email: 'STUDENT31@TEST.RW' }));
    assert.equal(dupEmail.status, 409);
    assert.equal(dupEmail.body.error.details.field, 'email');
    const dupNumber = await admin.post('/api/admin/students').send(student(33, { student_number: '2025cs031' }));
    assert.equal(dupNumber.status, 409);
    assert.equal(dupNumber.body.error.details.field, 'student_number');
    const staffDup = await admin.post('/api/admin/users').send({ full_name: 'Dup', email: 'ADMIN@test.rw', role: 'STAFF', password: 'Staff@2026' });
    assert.equal(staffDup.status, 409);
    await assert.rejects(() => db.run(`INSERT INTO users (public_id, email, password_hash, role_id, full_name) VALUES ('x','Admin@TEST.rw','h',1,'x')`), { code: '23505', constraint: 'uq_users_email_ci' });
    const upper = client(app); // case-insensitive sign-in
    assert.equal((await upper.post('/api/auth/login').send({ email: 'ADMIN@TEST.RW', password: 'Admin@2026' })).status, 200);
    const found = await admin.get('/api/admin/students?q=STUDENT%2031');
    assert.ok(found.body.rows.some((r) => r.id === id), 'search is case-insensitive');
    admin.setNow(T.early);
    const pay = (key, ref) => admin.post('/api/admin/payments').set('Idempotency-Key', key).send({ student_id: id, month: '2026-09', amount: 1000, method: 'MOBILE_MONEY', reference: ref, paid_on: '2026-09-03' });
    assert.equal((await pay('key-case-0001', 'Ref-CASE-1')).status, 201);
    assert.equal((await pay('key-case-0002', 'ref-case-1')).status, 409, 'references differing only in case are duplicates');
  });
  test('user input is bound as a parameter and cannot alter the SQL', async () => {
    const evil = "x%' OR 1=1; DROP TABLE students; --";
    const r = await admin.get(`/api/admin/students?q=${encodeURIComponent(evil)}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.total, 0);
    assert.ok((await db.get('SELECT COUNT(*) c FROM students')).c > 0);
    const a = await admin.get(`/api/admin/audit?q=${encodeURIComponent("'; DELETE FROM audit_logs; --")}`);
    assert.equal(a.status, 200);
    assert.ok((await db.get('SELECT COUNT(*) c FROM audit_logs')).c > 0);
  });
  test('concurrent billing of one student for one month creates exactly one bill', async () => {
    const id = await makeStudent(34, { pay: false });
    const plan = await payments.planByMonth('2026-09');
    const subs = await Promise.all(Array.from({ length: 6 }, () => payments.ensureSubscription(id, plan, new Date(T.early))));
    assert.equal(new Set(subs.map((s) => s.id)).size, 1);
    assert.equal((await db.get('SELECT COUNT(*) c FROM subscriptions WHERE student_id = ?', [id])).c, 1);
  });
  test('row counts report how many rows a statement changed', async () => {
    const res = await db.run("UPDATE settings SET updated_at = updated_at WHERE key IN ('timezone','currency')");
    assert.equal(res.rowCount, 2);
  });
});

describe('Transactions', () => {
  test('commit, and rollback leaves no trace', async () => {
    await db.transaction(async () => { await db.run("INSERT INTO custom_roles (name) VALUES ('tx-committed')"); });
    await assert.rejects(() => db.transaction(async () => {
      await db.run("INSERT INTO custom_roles (name) VALUES ('tx-rolled-back')");
      throw new Error('boom');
    }), /boom/);
    assert.ok(await db.get("SELECT 1 AS x FROM custom_roles WHERE name = 'tx-committed'"));
    assert.equal(await db.get("SELECT 1 AS x FROM custom_roles WHERE name = 'tx-rolled-back'"), undefined);
  });
  test('uncommitted work is invisible to other connections until COMMIT', async () => {
    let release; const gate = new Promise((r) => { release = r; });
    let inserted; const ready = new Promise((r) => { inserted = r; });
    const tx = db.transaction(async () => {
      await db.run("INSERT INTO custom_roles (name) VALUES ('tx-invisible')");
      inserted(); await gate;
    });
    await ready;
    const other = await getPool().query(`SELECT COUNT(*)::int c FROM "${db.schema}".custom_roles WHERE name = 'tx-invisible'`);
    assert.equal(other.rows[0].c, 0);
    release(); await tx;
    assert.equal((await db.get("SELECT COUNT(*) c FROM custom_roles WHERE name = 'tx-invisible'")).c, 1);
  });
  test('a nested transaction is a savepoint: its failure does not poison the outer one', async () => {
    await db.transaction(async () => {
      await db.run("INSERT INTO custom_roles (name) VALUES ('sp-outer')");
      await assert.rejects(() => db.transaction(async () => {
        await db.run("INSERT INTO custom_roles (name) VALUES ('sp-inner')");
        await db.run("INSERT INTO custom_roles (name) VALUES ('SP-OUTER')"); // case-insensitive duplicate
      }), { code: '23505' });
      await db.run("INSERT INTO custom_roles (name) VALUES ('sp-after')"); // would fail with 25P02 without the savepoint
    });
    const names = (await db.all("SELECT name FROM custom_roles WHERE name ILIKE 'sp-%' ORDER BY name")).map((r) => r.name);
    assert.deepEqual(names, ['sp-after', 'sp-outer']);
  });
  test('service code called inside a transaction joins it (audit rows roll back with the change)', async () => {
    const audit = require('../src/services/audit');
    const before = (await db.get("SELECT COUNT(*) c FROM audit_logs WHERE action = 'TX_PROBE'")).c;
    await assert.rejects(() => db.transaction(async () => {
      await audit.log({ actor: null, action: 'TX_PROBE' });
      throw new Error('abort');
    }));
    assert.equal((await db.get("SELECT COUNT(*) c FROM audit_logs WHERE action = 'TX_PROBE'")).c, before);
  });
  test('after-commit hooks run only when the transaction commits', async () => {
    const ran = [];
    await assert.rejects(() => db.transaction(async () => { dbm.afterCommit(() => ran.push('rolled-back')); throw new Error('x'); }));
    await db.transaction(async () => { dbm.afterCommit(() => ran.push('committed')); });
    assert.deepEqual(ran, ['committed']);
  });
  test('deadlocks and serialization failures are retried; other errors are not', async () => {
    let attempts = 0;
    assert.equal(await db.transaction(async () => { attempts += 1; if (attempts < 3) throw Object.assign(new Error('deadlock'), { code: '40P01' }); return 'done'; }), 'done');
    assert.equal(attempts, 3);
    let once = 0;
    await assert.rejects(() => db.transaction(async () => { once += 1; throw Object.assign(new Error('bad'), { code: '23505' }); }));
    assert.equal(once, 1);
  });
  test('work that outlives its transaction falls back to a normal connection instead of a released one', async () => {
    let later;
    await db.transaction(async () => { later = () => db.get('SELECT 42 AS answer'); });
    assert.equal((await later()).answer, 42);
  });
  test('one transaction can span the registry and an organization and rolls back both', async () => {
    const registry = getSystemDb();
    await assert.rejects(() => registry.transaction(async () => {
      await db.run("INSERT INTO custom_roles (name) VALUES ('cross-schema')");
      await registry.run("INSERT INTO organizations (id, slug, name, db_key) VALUES ('x-tx', 'x-tx', 'X', '99999999-9999-4999-8999-999999999999')");
      throw new Error('undo both');
    }), /undo both/);
    assert.equal(await db.get("SELECT 1 AS x FROM custom_roles WHERE name = 'cross-schema'"), undefined);
    assert.equal(await registry.get("SELECT 1 AS x FROM organizations WHERE id = 'x-tx'"), undefined);
  });
  test('an injected failure in the middle of recording a payment leaves nothing half-done', async () => {
    const id = await makeStudent(35, { pay: false });
    const snapshot = async () => ({
      payments: (await db.get('SELECT COUNT(*) c FROM payments')).c,
      paid: (await db.get('SELECT COALESCE(SUM(amount_paid),0) s FROM subscriptions WHERE student_id = ?', [id])).s,
      status: (await db.get('SELECT status FROM students WHERE id = ?', [id])).status,
      qr: (await db.get('SELECT COUNT(*) c FROM qr_tokens WHERE student_id = ?', [id])).c,
      notes: (await db.get('SELECT COUNT(*) c FROM notifications')).c,
    });
    const before = await snapshot();
    await db.exec(`CREATE FUNCTION fail_payment_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.action = 'PAYMENT_RECORDED' THEN RAISE EXCEPTION 'injected failure'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER fail_payment_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION fail_payment_audit();`);
    try {
      admin.setNow(T.early);
      const r = await admin.post('/api/admin/payments').send({ student_id: id, month: '2026-09', amount: 30000, method: 'CASH', paid_on: '2026-09-03' });
      assert.equal(r.status, 500);
      assert.equal(r.body.error.code, 'SERVER_ERROR');
      assert.ok(!JSON.stringify(r.body).includes('injected'));
    } finally {
      await db.exec('DROP TRIGGER fail_payment_audit ON audit_logs; DROP FUNCTION fail_payment_audit();');
    }
    assert.deepEqual(await snapshot(), before);
    // And the same request succeeds once the fault is gone.
    assert.equal((await admin.post('/api/admin/payments').send({ student_id: id, month: '2026-09', amount: 30000, method: 'CASH', paid_on: '2026-09-03' })).status, 201);
  });
});

describe('Organization isolation', () => {
  let orgA; let orgB;
  before(async () => {
    const mk = (slug) => organizations.create({ name: slug, slug, admin_full_name: `${slug} admin`, admin_email: `admin@${slug}.test`, admin_password: 'TenantX@2026' }, null, 'test');
    orgA = (await mk('iso-a')).organization;
    orgB = (await mk('iso-b')).organization;
    const a = getOrganizationDb(orgA); const b = getOrganizationDb(orgB);
    for (let i = 0; i < 3; i += 1) await a.run('INSERT INTO custom_roles (name) VALUES (?)', [`a-role-${i}`]);
    for (let i = 0; i < 5; i += 1) await b.run('INSERT INTO custom_roles (name) VALUES (?)', [`b-role-${i}`]);
  });

  test('schema names are derived from the random key, never from the slug', async () => {
    assert.equal(getOrganizationDb(orgA).schema, `${SCHEMA_PREFIX}org_${orgA.db_key.replace(/-/g, '')}`);
    const weird = await organizations.create({ name: 'Weird', slug: 'we"ird\'; DROP SCHEMA x; --', admin_full_name: 'W', admin_email: 'w@weird.test', admin_password: 'TenantX@2026' }, null, 'test');
    const schemas = await schemasWithPrefix();
    assert.ok(schemas.includes(getOrganizationDb(weird.organization).schema));
    assert.ok(schemas.every((s) => /^[a-z0-9_]+$/.test(s)), schemas.join(','));
    assert.ok(!schemas.some((s) => /ird|drop/i.test(s)));
  });
  test('the registry refuses a db_key that is not a UUID, and the app refuses to build a schema name from one', async () => {
    await assert.rejects(() => getSystemDb().run(`INSERT INTO organizations (id, slug, name, db_key) VALUES ('bad', 'bad', 'Bad', 'x"; DROP SCHEMA public CASCADE; --')`), { code: '23514' });
    assert.throws(() => getOrganizationDb({ id: 'bad', db_key: 'x"; DROP SCHEMA public CASCADE; --' }), /invalid database key/);
  });
  test('handles only ever see their own schema, even when pooled connections are shared and interleaved', async () => {
    const handles = [[getOrganizationDb(orgA), 3], [getOrganizationDb(orgB), 5], [getDb(), (await db.get('SELECT COUNT(*) c FROM custom_roles')).c]];
    const jobs = [];
    for (let i = 0; i < 240; i += 1) {
      const [h, expected] = handles[i % 3];
      jobs.push(h.get('SELECT COUNT(*) c, current_schema() s FROM custom_roles').then((r) => {
        assert.equal(r.s, h.schema);
        if (h !== getDb()) assert.equal(r.c, expected); // the default schema keeps gaining rows from other tests; compare below
      }));
    }
    await Promise.all(jobs);
  });
  test('every statement runs with ONLY its own schema on the search_path (and pooled connections are re-bound after rollbacks)', async () => {
    const a = getOrganizationDb(orgA); const b = getOrganizationDb(orgB);
    assert.equal((await a.get('SHOW search_path')).search_path, a.schema);
    assert.equal((await b.get('SHOW search_path')).search_path, b.schema);
    // An unqualified table name resolves in the handle's schema only; a table that exists solely
    // elsewhere is "not found" rather than silently read from another organization.
    await assert.rejects(() => a.get('SELECT 1 FROM organizations'), { code: '42P01' });
    // A rollback undoes SET search_path made inside the transaction. Sequence that would expose a stale
    // binding: connection bound to A -> a transaction switches it to B and rolls back (it is A again)
    // -> the next request for B must still run in B, not in whatever the connection silently reverted to.
    for (let i = 0; i < 12; i += 1) {
      await a.get('SELECT 1');
      await assert.rejects(() => a.transaction(async () => { await b.get('SELECT 1'); throw new Error('rollback'); }), /rollback/);
      assert.equal((await b.get('SELECT current_schema() s')).s, b.schema);
      await b.get('SELECT 1');
      await assert.rejects(() => b.transaction(async () => { await a.get('SELECT 1'); throw new Error('rollback'); }), /rollback/);
      assert.equal((await a.get('SELECT current_schema() s')).s, a.schema);
    }
  });
  test('concurrent HTTP requests from different organizations never mix data', async () => {
    const adminA = client(app); await adminA.login('admin@iso-a.test', 'TenantX@2026', 'iso-a');
    const adminB = client(app); await adminB.login('admin@iso-b.test', 'TenantX@2026', 'iso-b');
    const rolesOf = async (c) => (await c.get('/api/admin/roles')).body.rows.map((r) => r.name);
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => (i % 2 ? rolesOf(adminA) : rolesOf(adminB))));
    results.forEach((names, i) => {
      assert.ok(names.length > 0);
      assert.ok(names.every((n) => n.startsWith(i % 2 ? 'a-role' : 'b-role')), `request ${i}: ${names}`);
    });
  });
  test('sessions and session routing are per organization', async () => {
    const loginAs = client(app); await loginAs.login('admin@iso-a.test', 'TenantX@2026', 'iso-a');
    const routes = await getSystemDb().all('SELECT org_id FROM session_routes WHERE org_id = ?', [orgA.id]);
    assert.ok(routes.length >= 1);
    assert.ok((await getOrganizationDb(orgA).get('SELECT COUNT(*) c FROM sessions')).c >= 1);
    assert.equal((await getOrganizationDb(orgB).get('SELECT COUNT(*) c FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = ?)', ['admin@iso-a.test'])).c, 0);
    const before = (await getSystemDb().get('SELECT COUNT(*) c FROM session_routes')).c;
    assert.equal((await loginAs.post('/api/auth/logout')).status, 200);
    assert.equal((await getSystemDb().get('SELECT COUNT(*) c FROM session_routes')).c, before - 1);
    assert.equal((await loginAs.get('/api/admin/roles')).status, 401);
  });
  test('a failed organization creation leaves no schema, registry row or user behind', async () => {
    const schemasBefore = await schemasWithPrefix();
    const orgsBefore = (await getSystemDb().get('SELECT COUNT(*) c FROM organizations')).c;
    await assert.rejects(() => organizations.create({ name: 'Broken', slug: 'broken-org', admin_full_name: 'B', admin_email: null, admin_password: 'TenantX@2026' }, null, 'test'), { code: '23502' });
    assert.deepEqual(await schemasWithPrefix(), schemasBefore);
    assert.equal((await getSystemDb().get('SELECT COUNT(*) c FROM organizations')).c, orgsBefore);
    // ...and the slug is still free.
    assert.equal((await organizations.create({ name: 'Fixed', slug: 'broken-org', admin_full_name: 'B', admin_email: 'b@broken.test', admin_password: 'TenantX@2026' }, null, 'test')).organization.slug, 'broken-org');
  });
  test('an organization backup contains that organization only', async () => {
    const file = await backups.create(orgA);
    assert.match(file.filename, /^iso-a-.*\.json\.gz$/);
    const body = JSON.parse(zlib.gunzipSync(fs.readFileSync(backups.resolveFilename(file.filename))).toString());
    assert.equal(body.format, 'campus-meals-backup');
    const roleNames = body.tables.custom_roles.map((r) => r.name);
    assert.deepEqual(roleNames.sort(), ['a-role-0', 'a-role-1', 'a-role-2']);
    assert.ok(!JSON.stringify(body).includes('b-role-'));
    assert.ok(!JSON.stringify(body).includes('admin@iso-b.test'));
    assert.ok((await backups.list(orgA)).some((f) => f.filename === file.filename));
    assert.ok(!(await backups.list(orgB)).some((f) => f.filename === file.filename));
    assert.ok(backups.resolveFilename(file.filename, orgA));
    assert.equal(backups.resolveFilename(file.filename, orgB), null);
    fs.rmSync(backups.resolveFilename(file.filename)); // remove the file this test created
  });
});

describe('Authentication and session routing', () => {
  test('GET /api/auth/2fa/status works (it used to throw a ReferenceError)', async () => {
    const r = await staff.get('/api/auth/2fa/status');
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { enabled: false, enabled_at: null });
  });
  test('a password-reset token can be used exactly once, even by simultaneous requests', async () => {
    const fp = await client(app).post('/api/auth/forgot-password').send({ email: 'staff@test.rw' });
    const token = fp.body.reset_token;
    assert.ok(token);
    const results = await Promise.all(Array.from({ length: 5 }, () => client(app).post('/api/auth/reset-password').send({ token, new_password: 'Newpass@2026' })));
    assert.equal(results.filter((r) => r.status === 200).length, 1, results.map((r) => r.status).join(','));
    assert.equal(results.filter((r) => r.status === 400).length, 4);
    assert.equal((await client(app).post('/api/auth/login').send({ email: 'staff@test.rw', password: 'Newpass@2026' })).status, 200);
    await getDb().run("UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE email = 'admin@test.rw') WHERE email = 'staff@test.rw'"); // restore known credentials (same hash as admin)
    staff = client(app, T.lunch); await staff.login('staff@test.rw', 'Admin@2026');
  });
  test('two-factor sign-in works and a recovery code can only be spent once', async () => {
    const me = client(app, T.lunch); await me.login('admin@test.rw', 'Admin@2026');
    const setup2fa = await me.post('/api/auth/2fa/setup');
    assert.equal(setup2fa.status, 200);
    const codes = await me.post('/api/auth/2fa/enable').send({ code: totpCode(setup2fa.body.secret, new Date(T.lunch)) });
    assert.equal(codes.status, 200, JSON.stringify(codes.body));
    const recovery = codes.body.recovery_codes[0];
    assert.equal((await me.get('/api/auth/2fa/status')).body.enabled, true);
    const challenge = async () => (await client(app).post('/api/auth/login').send({ email: 'admin@test.rw', password: 'Admin@2026' })).body.challenge;
    const [c1, c2, c3] = [await challenge(), await challenge(), await challenge()];
    const verify = (c, code) => client(app).post('/api/auth/2fa/verify').send({ challenge: c, code });
    const spent = await Promise.all([verify(c1, recovery), verify(c2, recovery)]);
    assert.deepEqual(spent.map((r) => r.status).sort(), [200, 401]);
    assert.equal((await verify(c3, recovery)).status, 401, 'the recovery code is gone');
    // Turn it off again so the other tests can keep signing in with a password only.
    assert.equal((await me.post('/api/auth/2fa/disable').send({ code: totpCode(setup2fa.body.secret, new Date(Date.parse(T.lunch) + 30000)) })).status, 200);
  });
  test('a platform administrator gets exactly one shadow user per organization, even on simultaneous first requests', async () => {
    await getSystemDb().run(`INSERT INTO users (public_id, email, password_hash, role_id, full_name)
      VALUES ('PLATFORM-PG', 'platform@pg.test', ?, 1, 'Platform PG')`, [hashPassword('Platform@2026')]);
    const platform = client(app); await platform.login('platform@pg.test', 'Platform@2026', 'platform');
    const org = (await getSystemDb().get("SELECT * FROM organizations WHERE slug = 'iso-a'"));
    const results = await Promise.all(Array.from({ length: 8 }, () => platform.get('/api/admin/roles').set('X-Organization', 'iso-a')));
    assert.ok(results.every((r) => r.status === 200), results.map((r) => r.status).join(','));
    const links = await getOrganizationDb(org).get('SELECT COUNT(*) c FROM platform_admin_links');
    assert.equal(links.c, 1);
    assert.equal((await getOrganizationDb(org).get("SELECT COUNT(*) c FROM users WHERE email LIKE 'platform-%@platform.invalid'")).c, 1);
  });
});

describe('Payments under concurrency', () => {
  test('two simultaneous payments cannot together exceed the balance', async () => {
    const id = await makeStudent(41, { pay: false });
    admin.setNow(T.early);
    const pay = (ref) => admin.post('/api/admin/payments').send({ student_id: id, month: '2026-09', amount: 20000, method: 'MOBILE_MONEY', reference: ref, paid_on: '2026-09-03' });
    const [x, y] = await Promise.all([pay('RACE-A'), pay('RACE-B')]);
    assert.deepEqual([x.status, y.status].sort(), [201, 400], JSON.stringify([x.body, y.body]));
    const sub = await db.get('SELECT amount_due, amount_paid, status FROM subscriptions WHERE student_id = ?', [id]);
    assert.equal(sub.amount_paid, 20000);
    assert.equal(sub.status, 'PARTIALLY_PAID');
    assert.equal((await db.get('SELECT COUNT(*) c FROM payments WHERE student_id = ?', [id])).c, 1);
  });
  test('the same Idempotency-Key sent five times at once records one payment', async () => {
    const id = await makeStudent(42, { pay: false });
    admin.setNow(T.early);
    const key = 'idem-concurrent-0001';
    const rs = await Promise.all(Array.from({ length: 5 }, () => admin.post('/api/admin/payments').set('Idempotency-Key', key)
      .send({ student_id: id, month: '2026-09', amount: 10000, method: 'CASH', paid_on: '2026-09-03' })));
    assert.ok(rs.every((r) => [200, 201].includes(r.status)), rs.map((r) => r.status).join(','));
    assert.equal(new Set(rs.map((r) => r.body.payment.id)).size, 1);
    assert.equal(rs.filter((r) => r.status === 201).length, 1);
    assert.equal((await db.get('SELECT COUNT(*) c FROM payments WHERE student_id = ?', [id])).c, 1);
    assert.equal((await db.get('SELECT amount_paid FROM subscriptions WHERE student_id = ?', [id])).amount_paid, 10000);
  });
  test('a transaction reference can be used once, even when two requests race', async () => {
    const a = await makeStudent(43, { pay: false });
    const b = await makeStudent(44, { pay: false });
    admin.setNow(T.early);
    const pay = (id) => admin.post('/api/admin/payments').send({ student_id: id, month: '2026-09', amount: 5000, method: 'BANK_TRANSFER', reference: 'SAME-REF-9', paid_on: '2026-09-03' });
    const rs = await Promise.all([pay(a), pay(b)]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409]);
  });
  test('a payment cannot be refunded twice, even by simultaneous requests', async () => {
    const id = await makeStudent(45, { pay: true });
    const payment = await db.get('SELECT id FROM payments WHERE student_id = ?', [id]);
    const rs = await Promise.all([1, 2, 3].map(() => admin.post(`/api/admin/payments/${payment.id}/refund`).send({ reason: 'Duplicate payment entered' })));
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409, 409]);
    const sub = await db.get('SELECT amount_paid, amount_refunded FROM subscriptions WHERE student_id = ?', [id]);
    assert.deepEqual(sub, { amount_paid: 0, amount_refunded: 30000 });
  });
  test('paying the same bill from two directions leaves paid = sum of completed payments', async () => {
    const bad = await db.all(`SELECT sub.id FROM subscriptions sub LEFT JOIN payments p ON p.subscription_id = sub.id AND p.status = 'COMPLETED'
      GROUP BY sub.id HAVING sub.amount_paid <> COALESCE(SUM(p.amount), 0)`);
    assert.deepEqual(bad, []);
  });
});

describe('Meal scanning under concurrency and failure', () => {
  const scan = (c, payload) => c.post('/api/staff/scan').send({ payload });
  test('several students scanned at the same moment are all served exactly once', async () => {
    const ids = [];
    for (let n = 51; n <= 56; n += 1) ids.push(await makeStudent(n));
    const payloads = [];
    for (const id of ids) payloads.push(await qrOf(id));
    staff.setNow(T.lunch);
    const rs = await Promise.all(payloads.flatMap((p) => [scan(staff, p), scan(staff, p)]));
    const approved = rs.filter((r) => r.body.result === 'APPROVED').length;
    const already = rs.filter((r) => r.body.result === 'ALREADY_SERVED').length;
    assert.equal(approved, ids.length);
    assert.equal(already, ids.length);
    for (const id of ids) {
      assert.equal((await db.get("SELECT COUNT(*) c FROM meal_records WHERE student_id = ? AND meal_type = 'LUNCH'", [id])).c, 1);
      assert.equal((await db.get('SELECT COUNT(*) c FROM attendance WHERE student_id = ?', [id])).c, 1);
    }
    assert.equal((await db.get('SELECT COUNT(*) c FROM scan_attempts WHERE student_id = ANY(?::int[])', [ids])).c, ids.length * 2, 'every attempt is recorded');
  });
  test('when the database rejects the meal insert as a duplicate, the scan is refused cleanly and still logged', async () => {
    const id = await makeStudent(57);
    const payload = await qrOf(id);
    await db.exec(`CREATE FUNCTION fake_duplicate_meal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        RAISE EXCEPTION 'injected duplicate' USING ERRCODE = 'unique_violation'; END $$;
      CREATE TRIGGER fake_duplicate_meal BEFORE INSERT ON meal_records FOR EACH ROW EXECUTE FUNCTION fake_duplicate_meal();`);
    try {
      staff.setNow(T.lunch);
      const r = await scan(staff, payload);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(r.body.result, 'ALREADY_SERVED');
      assert.equal(r.body.approved, false);
    } finally {
      await db.exec('DROP TRIGGER fake_duplicate_meal ON meal_records; DROP FUNCTION fake_duplicate_meal();');
    }
    assert.equal((await db.get('SELECT COUNT(*) c FROM meal_records WHERE student_id = ?', [id])).c, 0);
    assert.equal((await db.get("SELECT COUNT(*) c FROM scan_attempts WHERE student_id = ? AND result = 'ALREADY_SERVED'", [id])).c, 1);
    assert.equal((await scan(staff, payload)).body.result, 'APPROVED', 'and the student can still be served afterwards');
  });
  test('a failure after the meal is written (attendance/audit) undoes the whole scan', async () => {
    const id = await makeStudent(58);
    const payload = await qrOf(id);
    await db.exec(`CREATE FUNCTION fail_attendance() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$;
      CREATE TRIGGER fail_attendance BEFORE INSERT ON attendance FOR EACH ROW EXECUTE FUNCTION fail_attendance();`);
    try {
      staff.setNow(T.lunch);
      assert.equal((await scan(staff, payload)).status, 500);
    } finally {
      await db.exec('DROP TRIGGER fail_attendance ON attendance; DROP FUNCTION fail_attendance();');
    }
    assert.equal((await db.get('SELECT COUNT(*) c FROM meal_records WHERE student_id = ?', [id])).c, 0, 'no meal without its attendance row');
    assert.equal((await db.get('SELECT COUNT(*) c FROM scan_attempts WHERE student_id = ?', [id])).c, 0);
    assert.equal((await scan(staff, payload)).body.result, 'APPROVED');
  });
});
