'use strict';
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { setup, teardown, client, at, request } = require('./helpers');
const { getSystemDb, getOrganizationDb } = require('../src/db');
const { hashPassword, totpCode } = require('../src/utils/crypto');

let app; let db;
let admin; let staff; let studentA; let studentB;
const T = {
  sepEarly: at('2026-09-03', '10:00'), // before due date
  lunch: at('2026-09-08', '12:15'),
  lunch2: at('2026-09-08', '12:20'),
  afternoon: at('2026-09-08', '16:00'),
  dinner: at('2026-09-08', '19:00'),
  dinner2: at('2026-09-08', '19:30'),
  nextLunch: at('2026-09-09', '12:00'),
  afterGrace: at('2026-09-12', '12:30'), // due 05 + 5 days grace => overdue from 11th
};
const ids = {};
const newStudent = (n, extra = {}) => ({
  full_name: `Student ${n}`, student_number: `2025CS${String(n).padStart(3, '0')}`, phone: `+25078800${String(n).padStart(4, '0')}`,
  email: `student${n}@test.rw`, gender: 'FEMALE', faculty: 'Science & Technology', program: 'BSc Computer Science',
  year_of_study: 2, meal_plan_id: 1, ...extra,
});

after(teardown);

before(async () => {
  ({ app, db } = await setup());
  admin = client(app, T.sepEarly); await admin.login('admin@test.rw', 'Admin@2026');
  staff = client(app, T.lunch); await staff.login('staff@test.rw', 'Staff@2026');
});

// ------------------------------------------------------------------ AUTH
describe('Authentication & authorisation', () => {
  test('admin, staff and invalid logins', async () => {
    const r = await client(app).post('/api/auth/login').send({ email: 'admin@test.rw', password: 'Admin@2026' });
    assert.equal(r.status, 200); assert.equal(r.body.user.role, 'ADMIN');
    assert.match(r.headers['set-cookie'][0], /HttpOnly/i);
    assert.match(r.headers['set-cookie'][0], /SameSite=Strict/i);
    assert.equal(r.body.user.password_hash, undefined);

    const bad = await client(app).post('/api/auth/login').send({ email: 'admin@test.rw', password: 'wrong-pass1' });
    assert.equal(bad.status, 401);
    const unknown = await client(app).post('/api/auth/login').send({ email: 'nobody@test.rw', password: 'wrong-pass1' });
    assert.equal(unknown.status, 401);
    assert.equal(bad.body.error.message, unknown.body.error.message, 'no user enumeration');
    const invalid = await client(app).post('/api/auth/login').send({ email: 'not-an-email', password: '' });
    assert.equal(invalid.status, 400); assert.ok(invalid.body.error.fields.email);
  });

  test('unauthenticated requests are rejected', async () => {
    for (const url of ['/api/admin/dashboard', '/api/admin/students', '/api/staff/scan/status', '/api/me/student/overview', '/api/auth/me']) {
      const r = await request(app).get(url);
      assert.equal(r.status, 401, url);
    }
  });

  test('state-changing requests need the CSRF header', async () => {
    const r = await admin.agent.post('/api/admin/payment-plans').send({ month: '2026-12', due_date: '2026-12-05', grace_days: 5 });
    assert.equal(r.status, 403);
  });

  test('role restrictions: staff cannot use admin APIs', async () => {
    assert.equal((await staff.get('/api/admin/students')).status, 403);
    assert.equal((await staff.post('/api/admin/payments').send({})).status, 403);
    assert.equal((await staff.patch('/api/admin/settings').send({ default_grace_days: 30 })).status, 403);
    assert.equal((await staff.get('/api/staff/scan/status')).status, 200);
  });

  test('account locks after 5 failed attempts', async () => {
    const c = client(app, T.sepEarly);
    await db.run(`INSERT INTO users (public_id, email, password_hash, role_id, full_name) VALUES ('USR-lock','lock@test.rw', ?, 2, 'Locky')`, [require('../src/utils/crypto').hashPassword('Right@2026')]);
    for (let i = 0; i < 5; i += 1) await c.post('/api/auth/login').send({ email: 'lock@test.rw', password: 'nope-nope1' });
    const r = await c.post('/api/auth/login').send({ email: 'lock@test.rw', password: 'Right@2026' });
    assert.equal(r.status, 401); assert.match(r.body.error.message, /Too many failed attempts/);
  });

  test('forgot and reset password use a single-use token', async () => {
    const c = client(app, T.sepEarly);
    const original = (await db.get("SELECT password_hash FROM users WHERE email='admin@test.rw'")).password_hash;
    const requested = await c.post('/api/auth/forgot-password').send({ email: 'admin@test.rw', organization_slug: 'default' });
    assert.equal(requested.status, 200);
    assert.ok(requested.body.reset_token);
    const reset = await c.post('/api/auth/reset-password').send({
      token: requested.body.reset_token,
      new_password: 'Temporary@2026',
      organization_slug: 'default',
    });
    assert.equal(reset.status, 200);
    const replay = await c.post('/api/auth/reset-password').send({
      token: requested.body.reset_token,
      new_password: 'Another@2026',
      organization_slug: 'default',
    });
    assert.equal(replay.status, 400);
    await db.run("UPDATE users SET password_hash=? WHERE email='admin@test.rw'", [original]);
  });

  test('TOTP 2FA setup, challenge and disable', async () => {
    await admin.login('admin@test.rw', 'Admin@2026');
    const setupResult = await admin.post('/api/auth/2fa/setup');
    assert.equal(setupResult.status, 200);
    assert.ok(setupResult.body.secret);
    assert.ok(setupResult.body.qr.startsWith('data:image/png'));
    const code = totpCode(setupResult.body.secret, new Date(T.sepEarly));
    const enabled = await admin.post('/api/auth/2fa/enable').send({ code });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.body.recovery_codes.length, 8);

    const challengeLogin = await client(app).post('/api/auth/login')
      .send({ email: 'admin@test.rw', password: 'Admin@2026', organization_slug: 'default' });
    assert.equal(challengeLogin.status, 200);
    assert.equal(challengeLogin.body.twoFactorRequired, true);
    const verifyCode = totpCode(setupResult.body.secret);
    const verified = await client(app).post('/api/auth/2fa/verify')
      .send({ challenge: challengeLogin.body.challenge, code: verifyCode });
    assert.equal(verified.status, 200);
    assert.equal(verified.body.user.role, 'ADMIN');

    const disableCode = totpCode(setupResult.body.secret, new Date(T.sepEarly));
    assert.equal((await admin.post('/api/auth/2fa/disable').send({ code: disableCode })).status, 200);
  });

  test('custom roles can be created and listed', async () => {
    const created = await admin.post('/api/admin/roles').send({
      name: 'Scanner supervisor',
      permissions: ['MEALS_SCAN', 'ATTENDANCE_VIEW', 'REPORTS_VIEW'],
    });
    assert.equal(created.status, 201);
    const listed = await admin.get('/api/admin/roles');
    assert.equal(listed.status, 200);
    assert.ok(listed.body.rows.some((role) => role.name === 'Scanner supervisor'));
  });

  test('sessions expire server-side', async () => {
    const c = client(app, '2026-09-01T08:00:00.000Z'); await c.login('staff@test.rw', 'Staff@2026');
    assert.equal((await c.get('/api/auth/me')).status, 200);
    c.setNow('2027-09-02T08:00:00.000Z'); // beyond SESSION_HOURS
    assert.equal((await c.get('/api/auth/me')).status, 401);
  });

  test('logout revokes the session server-side', async () => {
    const c = client(app); await c.login('staff@test.rw', 'Staff@2026');
    const cookie = c.agent.jar.getCookie('cm_sid', { path: '/', domain: '127.0.0.1', secure: false, script: false });
    assert.equal((await c.get('/api/auth/me')).status, 200);
    await c.post('/api/auth/logout');
    // Replaying the old cookie must fail too.
    const replay = await request(app).get('/api/auth/me').set('Cookie', `cm_sid=${cookie ? cookie.value : 'x'}`);
    assert.equal(replay.status, 401);
  });
});

// ------------------------------------------------------------------ SETUP: plan, registration, approval
describe('Registration and approval workflow', () => {
  test('admin creates the September 2026 plan', async () => {
    const r = await admin.post('/api/admin/payment-plans').send({ month: '2026-09', due_date: '2026-09-05', grace_days: 5 });
    assert.equal(r.status, 201); assert.equal(r.body.title, 'September 2026');
    const dup = await admin.post('/api/admin/payment-plans').send({ month: '2026-09', due_date: '2026-09-05', grace_days: 5 });
    assert.equal(dup.status, 409);
    const wrongMonth = await admin.post('/api/admin/payment-plans').send({ month: '2026-10', due_date: '2026-09-05', grace_days: 5 });
    assert.equal(wrongMonth.status, 400);
  });

  test('student self-registers and is PENDING; cannot pay or be scanned yet', async () => {
    const r = await client(app, T.sepEarly).post('/api/auth/register').send({ ...newStudent(1, { year_of_study: 4 }), password: 'Student@2026' });
    assert.equal(r.status, 201); assert.equal(r.body.student.status, 'PENDING');
    ids.a = (await db.get('SELECT id FROM students WHERE student_number = ?', ['2025CS001'])).id;
    assert.equal((await db.get('SELECT year_of_study FROM students WHERE id = ?', [ids.a])).year_of_study, 4);
    const pay = await admin.post('/api/admin/payments').send({ student_id: ids.a, month: '2026-09', amount: 30000, method: 'CASH', paid_on: '2026-09-02' });
    assert.equal(pay.status, 400); assert.match(pay.body.error.message, /approved or active/);
  });

  test('registration validation and duplicate protection', async () => {
    const bad = await client(app).post('/api/auth/register').send({ ...newStudent(2), email: 'x', phone: '12', year_of_study: 12, password: 'short' });
    assert.equal(bad.status, 400);
    for (const f of ['email', 'phone', 'year_of_study', 'password']) assert.ok(bad.body.error.fields[f], f);
    const fifthYear = await client(app).post('/api/auth/register').send({ ...newStudent(7, { year_of_study: 5 }), password: 'Student@2026' });
    assert.equal(fifthYear.status, 400);
    assert.ok(fifthYear.body.error.fields.year_of_study);
    const dupNumber = await client(app).post('/api/auth/register').send({ ...newStudent(3), student_number: '2025cs001', password: 'Student@2026' });
    assert.equal(dupNumber.status, 409); assert.match(dupNumber.body.error.message, /already registered/);
    const dupEmail = await admin.post('/api/admin/students').send({ ...newStudent(4), email: 'STUDENT1@test.rw' });
    assert.equal(dupEmail.status, 409);
  });

  test('admin approves: status APPROVED and the month is billed', async () => {
    const r = await admin.post(`/api/admin/students/${ids.a}/status`).send({ status: 'APPROVED' });
    assert.equal(r.status, 200); assert.equal(r.body.student.status, 'APPROVED');
    const sub = (await db.get('SELECT * FROM subscriptions WHERE student_id = ?', [ids.a]));
    assert.equal(sub.amount_due, 30000); assert.equal(sub.status, 'UNPAID');
    assert.equal(r.body.student.qr, null, 'no QR before payment');
  });

  test('admin registers more students directly (approved with a temporary password)', async () => {
    const b = await admin.post('/api/admin/students').send(newStudent(5));
    assert.equal(b.status, 201); assert.ok(b.body.temporary_password); ids.b = b.body.student.id; ids.bPwd = b.body.temporary_password;
    const lunchOnly = await admin.post('/api/admin/students').send(newStudent(6, { meal_plan_id: 2 }));
    ids.lunchOnly = lunchOnly.body.student.id;
    const unpaid = await admin.post('/api/admin/students').send(newStudent(7));
    ids.unpaid = unpaid.body.student.id;
    const partial = await admin.post('/api/admin/students').send(newStudent(8));
    ids.partial = partial.body.student.id;
  });

  test('invalid status transitions are refused and deactivation needs a reason', async () => {
    const r = await admin.post(`/api/admin/students/${ids.unpaid}/status`).send({ status: 'REJECTED', reason: 'x' });
    assert.equal(r.status, 400);
    const noReason = await admin.post(`/api/admin/students/${ids.unpaid}/status`).send({ status: 'SUSPENDED' });
    assert.equal(noReason.status, 400);
  });
});

// ------------------------------------------------------------------ PAYMENTS
describe('Payments', () => {
  test('full payment → PAID, account ACTIVE, QR issued, student notified', async () => {
    const r = await admin.post('/api/admin/payments').set('Idempotency-Key', 'pay-a-0001').send({
      student_id: ids.a, month: '2026-09', amount: 30000, method: 'MOBILE_MONEY', reference: 'MP20260901A', paid_on: '2026-09-02',
    });
    assert.equal(r.status, 201);
    assert.equal(r.body.payment.subscription_status, 'PAID');
    assert.equal(r.body.payment.remaining_balance, 0);
    assert.equal(r.body.payment.account_activated, true);
    const s = (await db.get('SELECT status FROM students WHERE id = ?', [ids.a]));
    assert.equal(s.status, 'ACTIVE');
    assert.ok((await db.get('SELECT 1 FROM qr_tokens WHERE student_id = ? AND revoked_at IS NULL', [ids.a])));
    assert.ok((await db.get(`SELECT 1 FROM notifications n JOIN students s ON s.user_id = n.user_id WHERE s.id = ? AND n.type = 'PAYMENT_RECORDED'`, [ids.a])));
  });

  test('double-click protection: same Idempotency-Key returns the same payment', async () => {
    const r = await admin.post('/api/admin/payments').set('Idempotency-Key', 'pay-a-0001').send({
      student_id: ids.a, month: '2026-09', amount: 30000, method: 'MOBILE_MONEY', reference: 'MP20260901A', paid_on: '2026-09-02',
    });
    assert.equal(r.status, 200); assert.equal(r.body.replayed, true);
    assert.equal((await db.get('SELECT COUNT(*) c FROM payments WHERE student_id = ?', [ids.a])).c, 1);
  });

  test('duplicate transaction reference is rejected', async () => {
    const r = await admin.post('/api/admin/payments').send({ student_id: ids.b, month: '2026-09', amount: 10000, method: 'MOBILE_MONEY', reference: 'mp20260901a', paid_on: '2026-09-02' });
    assert.equal(r.status, 409); assert.match(r.body.error.message, /already been recorded/);
  });

  test('paying an already fully paid month is rejected', async () => {
    const r = await admin.post('/api/admin/payments').send({ student_id: ids.a, month: '2026-09', amount: 1000, method: 'CASH', paid_on: '2026-09-03' });
    assert.equal(r.status, 409); assert.match(r.body.error.message, /already paid in full/);
  });

  test('partial payments, balances and percentage; overpayment refused', async () => {
    const p1 = await admin.post('/api/admin/payments').send({ student_id: ids.b, month: '2026-09', amount: 20000, method: 'CASH', paid_on: '2026-09-03' });
    assert.equal(p1.status, 201); assert.equal(p1.body.payment.subscription_status, 'PARTIALLY_PAID');
    assert.equal(p1.body.payment.remaining_balance, 10000);
    assert.match(p1.body.payment.reference, /^RCPT-202609-/);
    assert.equal((await db.get('SELECT status FROM students WHERE id = ?', [ids.b])).status, 'APPROVED', 'partial payment does not activate');

    const over = await admin.post('/api/admin/payments').send({ student_id: ids.b, month: '2026-09', amount: 15000, method: 'CASH', paid_on: '2026-09-03' });
    assert.equal(over.status, 400); assert.match(over.body.error.message, /exceeds the remaining balance of 10,000 RWF/);

    const subs = await admin.get('/api/admin/subscriptions?month=2026-09&q=Student%205');
    const row = subs.body.rows[0];
    assert.equal(row.amount_due, 30000); assert.equal(row.amount_paid, 20000); assert.equal(row.balance, 10000); assert.equal(row.percent_paid, 66.7);

    const p2 = await admin.post('/api/admin/payments').send({ student_id: ids.b, month: '2026-09', amount: 10000, method: 'BANK_TRANSFER', reference: 'BK-778812', paid_on: '2026-09-03' });
    assert.equal(p2.body.payment.subscription_status, 'PAID');
    assert.equal(p2.body.payment.account_activated, true);
  });

  test('input validation: non-cash needs reference, no negative / future / fractional amounts', async () => {
    const noRef = await admin.post('/api/admin/payments').send({ student_id: ids.unpaid, month: '2026-09', amount: 1000, method: 'MOBILE_MONEY', paid_on: '2026-09-02' });
    assert.equal(noRef.status, 400); assert.ok(noRef.body.error.fields.reference);
    const neg = await admin.post('/api/admin/payments').send({ student_id: ids.unpaid, month: '2026-09', amount: -5, method: 'CASH', paid_on: '2026-09-02' });
    assert.equal(neg.status, 400);
    const frac = await admin.post('/api/admin/payments').send({ student_id: ids.unpaid, month: '2026-09', amount: 100.5, method: 'CASH', paid_on: '2026-09-02' });
    assert.equal(frac.status, 400);
    const future = await admin.post('/api/admin/payments').send({ student_id: ids.unpaid, month: '2026-09', amount: 1000, method: 'CASH', paid_on: '2026-09-20' });
    assert.equal(future.status, 400); assert.match(future.body.error.message, /future/);
    const noPlan = await admin.post('/api/admin/payments').send({ student_id: ids.unpaid, month: '2027-01', amount: 1000, method: 'CASH', paid_on: '2026-09-02' });
    assert.equal(noPlan.status, 400); assert.match(noPlan.body.error.message, /no payment plan/i);
  });

  test('lunch-only student pays their own (lower) fee; partial student pays half', async () => {
    const l = await admin.post('/api/admin/payments').send({ student_id: ids.lunchOnly, month: '2026-09', amount: 18000, method: 'CASH', paid_on: '2026-09-02' });
    assert.equal(l.body.payment.subscription_status, 'PAID');
    const h = await admin.post('/api/admin/payments').send({ student_id: ids.partial, month: '2026-09', amount: 15000, method: 'CASH', paid_on: '2026-09-02' });
    assert.equal(h.body.payment.subscription_status, 'PARTIALLY_PAID');
    // Partial students are allowed to be activated manually, but still cannot eat (tested under meals).
    const act = await admin.post(`/api/admin/students/${ids.partial}/status`).send({ status: 'ACTIVE' });
    assert.equal(act.body.student.status, 'ACTIVE');
    const act2 = await admin.post(`/api/admin/students/${ids.unpaid}/status`).send({ status: 'ACTIVE' });
    assert.equal(act2.body.student.status, 'ACTIVE');
  });

  test('amount-due change needs a reason, is audited, cannot go below what was paid', async () => {
    const sub = (await db.get('SELECT id FROM subscriptions WHERE student_id = ?', [ids.partial]));
    const noReason = await admin.patch(`/api/admin/subscriptions/${sub.id}`).send({ amount_due: 25000 });
    assert.equal(noReason.status, 400);
    const tooLow = await admin.patch(`/api/admin/subscriptions/${sub.id}`).send({ amount_due: 10000, reason: 'Bursary' });
    assert.equal(tooLow.status, 400);
    const ok = await admin.patch(`/api/admin/subscriptions/${sub.id}`).send({ amount_due: 25000, reason: 'Partial bursary' });
    assert.equal(ok.status, 200); assert.equal(ok.body.amount_due, 25000);
    const log = (await db.get(`SELECT * FROM audit_logs WHERE action = 'AMOUNT_DUE_CHANGED' ORDER BY id DESC`));
    assert.equal(JSON.parse(log.old_values).amount_due, 30000);
    assert.equal(JSON.parse(log.new_values).amount_due, 25000);
    assert.equal(log.reason, 'Partial bursary');
    assert.match(log.user_label, /Test Admin/);
    await admin.patch(`/api/admin/subscriptions/${sub.id}`).send({ amount_due: 30000, reason: 'Bursary withdrawn' });
  });

  test('refund recalculates the balance and status', async () => {
    const c = client(app, T.sepEarly); await c.login('admin@test.rw', 'Admin@2026');
    const extra = await admin.post('/api/admin/students').send(newStudent(9));
    const id = extra.body.student.id;
    const p = await admin.post('/api/admin/payments').send({ student_id: id, month: '2026-09', amount: 30000, method: 'CASH', paid_on: '2026-09-02' });
    const r = await admin.post(`/api/admin/payments/${p.body.payment.id}/refund`).send({ reason: 'Paid twice by mistake' });
    assert.equal(r.status, 200); assert.equal(r.body.payment.status, 'REFUNDED');
    const sub = (await db.get('SELECT * FROM subscriptions WHERE student_id = ?', [id]));
    assert.equal(sub.amount_paid, 0); assert.equal(sub.amount_refunded, 30000); assert.equal(sub.status, 'REFUNDED');
    const again = await admin.post(`/api/admin/payments/${p.body.payment.id}/refund`).send({ reason: 'again' });
    assert.equal(again.status, 409);
    ids.refunded = id;
  });

  test('students cannot record or change payments', async () => {
    const s = client(app, T.sepEarly); await s.login('student1@test.rw', 'Student@2026');
    assert.equal((await s.post('/api/admin/payments').send({ student_id: ids.a, month: '2026-09', amount: 1, method: 'CASH', paid_on: '2026-09-01' })).status, 403);
    assert.equal((await s.post('/api/admin/payments/1/refund').send({ reason: 'mine' })).status, 403);
    assert.equal((await s.patch('/api/admin/subscriptions/1').send({ amount_due: 0, reason: 'free food' })).status, 403);
  });
});

// ------------------------------------------------------------------ QR
describe('QR codes', () => {
  test('student sees own QR; payload contains no personal data', async () => {
    const s = client(app, T.sepEarly); await s.login('student1@test.rw', 'Student@2026');
    const r = await s.get('/api/me/student/qr');
    assert.equal(r.status, 200);
    assert.match(r.body.payload, /^CMQR1:[A-Za-z0-9_-]{32}$/);
    assert.match(r.body.image, /^data:image\/png;base64,/);
    for (const pii of ['Student', '2025CS001', 'student1@test.rw', '+2507']) assert.ok(!r.body.payload.includes(pii), pii);
    ids.qrA = r.body.payload;
    const stored = (await db.get('SELECT token_hash, token_enc FROM qr_tokens WHERE student_id = ? AND revoked_at IS NULL', [ids.a]));
    assert.ok(!stored.token_enc.includes(ids.qrA.slice(6)), 'raw token is not stored in plain text');
    assert.ok(!stored.token_hash.includes(ids.qrA.slice(6)));
  });

  test('student without an active account has no QR; students cannot read others\' QR', async () => {
    const s = client(app, T.sepEarly); await s.login('student1@test.rw', 'Student@2026');
    assert.equal((await s.get(`/api/admin/students/${ids.b}/qr`)).status, 403);
    const pending = client(app, T.sepEarly);
    await client(app).post('/api/auth/register').send({ ...newStudent(20), password: 'Student@2026' });
    await pending.login('student20@test.rw', 'Student@2026');
    assert.equal((await pending.get('/api/me/student/qr')).status, 404);
  });

  test('B and lunch-only QR fetched by admin', async () => {
    ids.qrB = (await admin.get(`/api/admin/students/${ids.b}/qr`)).body.payload;
    ids.qrLunchOnly = (await admin.get(`/api/admin/students/${ids.lunchOnly}/qr`)).body.payload;
    ids.qrUnpaid = (await admin.get(`/api/admin/students/${ids.unpaid}/qr`)).body.payload;
    ids.qrPartial = (await admin.get(`/api/admin/students/${ids.partial}/qr`)).body.payload;
    for (const k of ['qrB', 'qrLunchOnly', 'qrUnpaid', 'qrPartial']) assert.match(ids[k], /^CMQR1:/, k);
    assert.equal(new Set([ids.qrA, ids.qrB, ids.qrLunchOnly, ids.qrUnpaid, ids.qrPartial]).size, 5, 'codes are unique');
  });
});

// ------------------------------------------------------------------ MEALS
describe('Meal scanning', () => {
  const scan = (payload, extra = {}) => staff.post('/api/staff/scan').send({ payload, ...extra });

  test('lunch at 12:15 is approved and recorded', async () => {
    staff.setNow(T.lunch);
    const r = await scan(ids.qrA);
    assert.equal(r.status, 200);
    assert.equal(r.body.result, 'APPROVED'); assert.equal(r.body.approved, true);
    assert.equal(r.body.meal_type, 'LUNCH'); assert.equal(r.body.meal_date, '2026-09-08');
    assert.equal(r.body.student.full_name, 'Student 1'); assert.equal(r.body.student.student_number, '2025CS001');
    const m = (await db.all('SELECT * FROM meal_records WHERE student_id = ?', [ids.a]));
    assert.equal(m.length, 1); assert.equal(m[0].meal_type, 'LUNCH');
    const staffId = (await db.get(`SELECT id FROM users WHERE email='staff@test.rw'`)).id;
    assert.equal(m[0].staff_user_id, staffId); assert.equal(m[0].location, 'Main Cafeteria'); assert.ok(m[0].qr_token_id);
    const att = (await db.get('SELECT * FROM attendance WHERE student_id = ? AND attend_date = ?', [ids.a, '2026-09-08']));
    assert.equal(att.lunch_served, 1); assert.equal(att.dinner_served, 0);
  });

  test('second lunch scan at 12:20 is rejected: already served', async () => {
    staff.setNow(T.lunch2);
    const r = await scan(ids.qrA);
    assert.equal(r.body.result, 'ALREADY_SERVED'); assert.equal(r.body.approved, false);
    assert.match(r.body.message, /already received lunch today \(at 12:15\)/);
    assert.equal((await db.get('SELECT COUNT(*) c FROM meal_records WHERE student_id = ?', [ids.a])).c, 1);
  });

  test('five simultaneous scans of one code produce exactly one meal', async () => {
    staff.setNow(T.lunch2);
    const results = await Promise.all(Array.from({ length: 5 }, () => scan(ids.qrB)));
    const approved = results.filter((r) => r.body.result === 'APPROVED').length;
    assert.equal(approved, 1);
    assert.equal(results.filter((r) => r.body.result === 'ALREADY_SERVED').length, 4);
    assert.equal((await db.get('SELECT COUNT(*) c FROM meal_records WHERE student_id = ?', [ids.b])).c, 1);
  });

  test('dinner the same day is approved (lunch and dinner are separate meals)', async () => {
    staff.setNow(T.dinner);
    const r = await scan(ids.qrA);
    assert.equal(r.body.result, 'APPROVED'); assert.equal(r.body.meal_type, 'DINNER');
    const att = (await db.get('SELECT * FROM attendance WHERE student_id = ? AND attend_date = ?', [ids.a, '2026-09-08']));
    assert.equal(att.lunch_served, 1); assert.equal(att.dinner_served, 1);
  });

  test('second dinner is rejected', async () => {
    staff.setNow(T.dinner2);
    const r = await scan(ids.qrA);
    assert.equal(r.body.result, 'ALREADY_SERVED'); assert.match(r.body.message, /dinner/);
  });

  test('next day lunch is allowed again', async () => {
    staff.setNow(T.nextLunch);
    assert.equal((await scan(ids.qrA)).body.result, 'APPROVED');
  });

  test('outside meal time is rejected and nothing is recorded', async () => {
    staff.setNow(T.afternoon);
    const before = (await db.get('SELECT COUNT(*) c FROM meal_records')).c;
    const r = await scan(ids.qrB);
    assert.equal(r.body.result, 'OUTSIDE_MEAL_TIME'); assert.match(r.body.message, /Lunch 11:00–14:00, Dinner 18:00–21:00/);
    const forced = await scan(ids.qrB, { meal_type: 'LUNCH' });
    assert.equal(forced.body.result, 'OUTSIDE_MEAL_TIME');
    staff.setNow(T.dinner);
    const lunchDuringDinner = await scan(ids.qrB, { meal_type: 'LUNCH' });
    assert.equal(lunchDuringDinner.body.result, 'OUTSIDE_MEAL_TIME');
    assert.equal((await db.get('SELECT COUNT(*) c FROM meal_records')).c, before);
  });

  test('unpaid and partially-paid students are rejected', async () => {
    staff.setNow(T.lunch);
    const u = await scan(ids.qrUnpaid);
    assert.equal(u.body.result, 'PAYMENT_NOT_VALID'); assert.match(u.body.message, /not paid/);
    const p = await scan(ids.qrPartial);
    assert.equal(p.body.result, 'PAYMENT_NOT_VALID'); assert.match(p.body.message, /partly paid \(balance 15,000 RWF\)/);
    assert.equal(p.body.payment.balance, 15000);
  });

  test('partial payments can be allowed by an admin setting', async () => {
    await admin.patch('/api/admin/settings').send({ allow_partial_payment_meals: true });
    staff.setNow(T.lunch);
    assert.equal((await scan(ids.qrPartial)).body.result, 'APPROVED');
    await admin.patch('/api/admin/settings').send({ allow_partial_payment_meals: false });
  });

  test('overdue payment is rejected after the grace period', async () => {
    staff.setNow(T.afterGrace);
    const r = await scan(ids.qrUnpaid);
    assert.equal(r.body.result, 'PAYMENT_OVERDUE');
    assert.equal((await db.get('SELECT status FROM subscriptions WHERE student_id = ?', [ids.unpaid])).status, 'OVERDUE');
  });

  test('meal not in the student\'s plan is rejected', async () => {
    staff.setNow(T.dinner);
    const r = await scan(ids.qrLunchOnly);
    assert.equal(r.body.result, 'NOT_IN_PLAN'); assert.match(r.body.message, /does not include dinner/);
  });

  test('invalid, malformed and forged QR codes are rejected', async () => {
    staff.setNow(T.lunch);
    for (const payload of ['hello', '', 'CMQR1:short', `CMQR1:${'A'.repeat(32)}`, '2025CS001', "CMQR1:' OR 1=1 --xxxxxxxxxxxxxxxxxxxxx"]) {
      const r = await scan(payload);
      assert.equal(r.status, 200); assert.equal(r.body.result, 'INVALID_QR', payload); assert.equal(r.body.student, null);
    }
  });

  test('inactive student is rejected', async () => {
    await admin.post(`/api/admin/students/${ids.lunchOnly}/status`).send({ status: 'SUSPENDED', reason: 'Card sharing' });
    staff.setNow(T.nextLunch);
    const r = await scan(ids.qrLunchOnly);
    // Suspension revokes the code, so the old code now reads as replaced/invalid.
    assert.equal(r.body.result, 'INVALID_QR');
    await admin.post(`/api/admin/students/${ids.lunchOnly}/status`).send({ status: 'ACTIVE' });
    const fresh = (await admin.get(`/api/admin/students/${ids.lunchOnly}/qr`)).body.payload;
    assert.notEqual(fresh, ids.qrLunchOnly);
    await admin.post(`/api/admin/students/${ids.lunchOnly}/status`).send({ status: 'INACTIVE', reason: 'Left programme' });
    await db.run('UPDATE qr_tokens SET revoked_at = NULL WHERE student_id = ? AND id = (SELECT MAX(id) FROM qr_tokens WHERE student_id = ?)', [ids.lunchOnly, ids.lunchOnly]);
    const r2 = await scan(fresh);
    assert.equal(r2.body.result, 'ACCOUNT_INACTIVE'); assert.match(r2.body.message, /inactive/);
  });

  test('regenerated QR code invalidates the previous one', async () => {
    const r = await admin.post(`/api/admin/students/${ids.b}/qr`).send({ reason: 'Phone stolen' });
    assert.equal(r.status, 200); assert.notEqual(r.body.payload, ids.qrB);
    staff.setNow(at('2026-09-10', '12:00'));
    const old = await scan(ids.qrB);
    assert.equal(old.body.result, 'INVALID_QR'); assert.match(old.body.message, /newer one/);
    assert.equal((await scan(r.body.payload)).body.result, 'APPROVED');
    ids.qrB = r.body.payload;
  });

  test('expired QR token is rejected', async () => {
    await db.run(`UPDATE qr_tokens SET expires_at = '2026-09-01T00:00:00.000Z' WHERE student_id = ? AND revoked_at IS NULL`, [ids.b]);
    staff.setNow(at('2026-09-11', '12:00'));
    assert.equal((await scan(ids.qrB)).body.result, 'QR_EXPIRED');
    await db.run(`UPDATE qr_tokens SET expires_at = NULL WHERE student_id = ? AND revoked_at IS NULL`, [ids.b]);
  });

  test('students cannot scan', async () => {
    const s = client(app, T.lunch); await s.login('student1@test.rw', 'Student@2026');
    assert.equal((await s.post('/api/staff/scan').send({ payload: ids.qrA })).status, 403);
  });

  test('every attempt is logged; only approvals create meal records', async () => {
    const attempts = (await db.all('SELECT result, COUNT(*) c FROM scan_attempts GROUP BY result'));
    const byResult = Object.fromEntries(attempts.map((a) => [a.result, a.c]));
    const meals = (await db.get('SELECT COUNT(*) c FROM meal_records')).c;
    assert.equal(byResult.APPROVED, meals);
    assert.ok(byResult.ALREADY_SERVED >= 6); assert.ok(byResult.INVALID_QR >= 6);
    assert.ok((await db.get(`SELECT COUNT(*) c FROM audit_logs WHERE action = 'MEAL_SCAN'`)).c >= attempts.reduce((a, b) => a + b.c, 0));
  });

  test('admin can move the lunch window; scanning follows the new rule', async () => {
    const bad = await admin.patch('/api/admin/settings').send({ meal_windows: { LUNCH: { start: '15:00', end: '14:00', enabled: true }, DINNER: { start: '18:00', end: '21:00', enabled: true } } });
    assert.equal(bad.status, 400);
    const ok = await admin.patch('/api/admin/settings').send({ meal_windows: { LUNCH: { start: '11:30', end: '16:30', enabled: true }, DINNER: { start: '18:00', end: '21:00', enabled: true } }, reason: 'Exam week' });
    assert.equal(ok.status, 200);
    staff.setNow(at('2026-09-10', '16:00'));
    const st = await staff.get('/api/staff/scan/status');
    assert.equal(st.body.current_meal, 'LUNCH');
    await admin.patch('/api/admin/settings').send({ meal_windows: { LUNCH: { start: '11:00', end: '14:00', enabled: true }, DINNER: { start: '18:00', end: '21:00', enabled: true } } });
    const log = (await db.get(`SELECT * FROM audit_logs WHERE action='SETTINGS_UPDATED' AND reason='Exam week'`));
    assert.ok(log);
  });

  test('disabled dinner service is refused', async () => {
    await admin.patch('/api/admin/settings').send({ meal_windows: { LUNCH: { start: '11:00', end: '14:00', enabled: true }, DINNER: { start: '18:00', end: '21:00', enabled: false } } });
    staff.setNow(at('2026-09-10', '19:00'));
    const r = await scan(ids.qrA, { meal_type: 'DINNER' });
    assert.equal(r.body.result, 'MEAL_NOT_AVAILABLE');
    await admin.patch('/api/admin/settings').send({ meal_windows: { LUNCH: { start: '11:00', end: '14:00', enabled: true }, DINNER: { start: '18:00', end: '21:00', enabled: true } } });
  });

  test('staff see only today\'s meal records', async () => {
    staff.setNow(T.lunch);
    const r = await staff.get('/api/staff/meals?date=2026-09-09');
    assert.equal(r.status, 200);
    assert.ok(r.body.rows.every((m) => m.meal_date === '2026-09-08'));
    const cnt = async (t) => (await db.get(`SELECT COUNT(*) c FROM meal_records WHERE meal_date='2026-09-08' AND meal_type=?`, [t])).c;
    assert.equal(r.body.counts.lunch, await cnt('LUNCH')); // A, B and the partial-payment student on the 8th
    assert.equal(r.body.counts.lunch, 3);
    assert.equal(r.body.counts.dinner, await cnt('DINNER'));
  });
});

// ------------------------------------------------------------------ REPORTS & DASHBOARD
describe('Reports and dashboard', () => {
  test('payment report totals and balances are correct', async () => {
    admin.setNow(at('2026-09-12', '09:00'));
    const r = await admin.get('/api/admin/reports/payments?month=2026-09');
    assert.equal(r.status, 200);
    const sumDue = r.body.rows.reduce((a, x) => a + x.amount_due, 0);
    const sumPaid = r.body.rows.reduce((a, x) => a + x.amount_paid, 0);
    const dbDue = (await db.get(`SELECT SUM(amount_due) s FROM subscriptions`)).s;
    const dbPaid = (await db.get(`SELECT SUM(amount) s FROM payments WHERE status = 'COMPLETED'`)).s;
    assert.equal(sumDue, dbDue); assert.equal(sumPaid, dbPaid);
    for (const row of r.body.rows) assert.equal(row.balance, row.amount_due - row.amount_paid);
    const byName = Object.fromEntries(r.body.rows.map((x) => [x.full_name, x]));
    assert.equal(byName['Student 1'].status, 'PAID');
    assert.equal(byName['Student 7'].status, 'OVERDUE');
    assert.equal(byName['Student 8'].status, 'OVERDUE'); // partial, grace over
    assert.equal(byName['Student 9'].status, 'REFUNDED');
  });

  test('meal report counts match the database', async () => {
    const r = await admin.get('/api/admin/reports/meals?from=2026-09-01&to=2026-09-30');
    const lunches = (await db.get(`SELECT COUNT(*) c FROM meal_records WHERE meal_type='LUNCH'`)).c;
    const dinners = (await db.get(`SELECT COUNT(*) c FROM meal_records WHERE meal_type='DINNER'`)).c;
    assert.equal(r.body.rows.length, lunches + dinners);
    assert.deepEqual(r.body.summary.slice(1).map((x) => x[1]), [lunches, dinners]);
    const lunchOnly = await admin.get('/api/admin/reports/meals?from=2026-09-01&to=2026-09-30&mealType=LUNCH');
    assert.equal(lunchOnly.body.rows.length, lunches);
  });

  test('monthly report is internally consistent', async () => {
    const r = await admin.get('/api/admin/reports/monthly?month=2026-09');
    const d = r.body.data;
    assert.equal(d.total_due - d.total_revenue, d.total_unpaid);
    assert.equal(d.total_lunches + d.total_dinners, d.total_meals);
    assert.equal(d.total_meals, (await db.get('SELECT COUNT(*) c FROM meal_records')).c);
    assert.equal(d.total_revenue, (await db.get(`SELECT SUM(amount) s FROM payments WHERE status='COMPLETED'`)).s);
  });

  test('attendance for a day lists present and absent active students', async () => {
    const r = await admin.get('/api/admin/attendance?date=2026-09-08');
    assert.equal(r.status, 200);
    const present = r.body.rows.filter((x) => x.presence === 'PRESENT').map((x) => x.full_name).sort();
    assert.ok(present.includes('Student 1') && present.includes('Student 5'));
    assert.equal(r.body.present + r.body.absent, r.body.rows.length);
    const sum = await admin.get('/api/admin/attendance/summary?from=2026-09-08&to=2026-09-10');
    assert.equal(sum.body.days, 3);
    const a = sum.body.rows.find((x) => x.full_name === 'Student 1');
    assert.equal(a.days_present, 2); assert.equal(a.lunches, 2); assert.equal(a.dinners, 1); assert.equal(a.percent, 66.7);
    const bad = await admin.get('/api/admin/attendance/summary?from=2026-09-10&to=2026-09-01');
    assert.equal(bad.status, 400);
  });

  test('CSV and PDF exports', async () => {
    const csv = await admin.get('/api/admin/reports/payments?month=2026-09&format=csv');
    assert.equal(csv.status, 200); assert.match(csv.headers['content-type'], /text\/csv/);
    assert.ok(csv.text.startsWith('\uFEFFStudent,Student ID,Faculty,Month,Amount due'));
    const pdf = await admin.get('/api/admin/reports/monthly?month=2026-09&format=pdf').buffer(true).parse((res, cb) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    assert.equal(pdf.status, 200); assert.equal(pdf.body.slice(0, 4).toString(), '%PDF');
    const frenchCsv = await admin.get('/api/admin/reports/monthly?month=2026-09&format=csv&language=fr');
    assert.equal(frenchCsv.status, 200);
    assert.ok(frenchCsv.text.startsWith('\uFEFFIndicateur,Valeur'));
    assert.match(frenchCsv.text, /Nombre total d’étudiants inscrits/);
    const frenchPdf = await admin.get('/api/admin/reports/monthly?month=2026-09&format=pdf&language=fr').buffer(true).parse((res, cb) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    assert.equal(frenchPdf.status, 200); assert.equal(frenchPdf.body.slice(0, 4).toString(), '%PDF');
  });

  test('dashboard numbers match the database', async () => {
    admin.setNow(T.dinner2);
    const r = await admin.get('/api/admin/dashboard');
    assert.equal(r.status, 200);
    const d = r.body;
    assert.equal(d.meals.lunch_today, 3); assert.equal(d.meals.dinner_today, 1); assert.equal(d.meals.total_today, 4);
    assert.equal(d.students.active, (await db.get(`SELECT COUNT(*) c FROM students WHERE status='ACTIVE'`)).c);
    assert.equal(d.payments.collected, (await db.get(`SELECT SUM(sub.amount_paid) s FROM subscriptions sub JOIN students s ON s.id=sub.student_id WHERE s.status IN ('APPROVED','ACTIVE')`)).s);
    assert.equal(d.charts.meals_by_day.length, 14);
    const day = d.charts.meals_by_day.find((x) => x.date === '2026-09-08');
    assert.deepEqual([day.lunch, day.dinner], [3, 1]);
    assert.equal(d.charts.revenue_by_month.length, 6);
  });
});

// ------------------------------------------------------------------ NOTIFICATIONS
describe('Notifications and reminders', () => {
  test('due-soon reminder fires once, even when the job runs twice', async () => {
    const c = client(app, at('2026-10-02', '08:00')); await c.login('admin@test.rw', 'Admin@2026');
    await c.post('/api/admin/payment-plans').send({ month: '2026-10', due_date: '2026-10-05', grace_days: 5 });
    const first = await c.post('/api/admin/notifications/run-reminders');
    assert.ok(first.body.due > 0);
    const second = await c.post('/api/admin/notifications/run-reminders');
    assert.equal(second.body.due, 0);
    const n = (await db.get(`SELECT message FROM notifications WHERE type='PAYMENT_DUE' AND channel='IN_APP' LIMIT 1`));
    assert.match(n.message, /October 2026 meal payment is due in 3 days/);
    const sms = (await db.get(`SELECT delivery_status FROM notifications WHERE type='PAYMENT_DUE' AND channel='SMS' LIMIT 1`));
    assert.equal(sms.delivery_status, 'MOCK_SENT');
  });

  test('student reads and marks notifications', async () => {
    const s = client(app, T.lunch); await s.login('student1@test.rw', 'Student@2026');
    const r = await s.get('/api/me/notifications');
    assert.ok(r.body.unread > 0);
    assert.ok(r.body.rows.some((x) => x.type === 'MEAL_RECORDED'));
    assert.ok(r.body.rows.some((x) => x.type === 'PAYMENT_RECORDED'));
    await s.post('/api/me/notifications/read-all');
    assert.equal((await s.get('/api/me/notifications')).body.unread, 0);
  });

  test('broadcast to unpaid students', async () => {
    const r = await admin.post('/api/admin/notifications/broadcast').send({ target: 'UNPAID', month: '2026-09', title: 'Reminder', message: 'Please pay at the dining office.' });
    assert.equal(r.status, 200); assert.ok(r.body.recipients >= 2);
    const bad = await admin.post('/api/admin/notifications/broadcast').send({ target: 'UNPAID', title: 'x', message: 'y' });
    assert.equal(bad.status, 400);
  });
});

// ------------------------------------------------------------------ STUDENT PORTAL & SECURITY
describe('Student portal and security', () => {
  test('student overview shows plan, balance and history for themselves only', async () => {
    const s = client(app, T.dinner2); await s.login('student1@test.rw', 'Student@2026');
    const r = await s.get('/api/me/student/overview');
    assert.equal(r.status, 200);
    assert.equal(r.body.student.full_name, 'Student 1');
    assert.equal(r.body.current_subscription.status, 'PAID');
    assert.equal(r.body.payments.length, 1);
    assert.deepEqual(r.body.today_served.sort(), ['DINNER', 'LUNCH']);
    assert.equal((await s.get('/api/admin/students')).status, 403);
    assert.equal((await s.get('/api/admin/dashboard')).status, 403);
  });

  test('student can update phone but not their status or plan', async () => {
    const s = client(app, T.lunch); await s.login('student1@test.rw', 'Student@2026');
    const r = await s.patch('/api/me/student/profile').send({ phone: '+250788999000', status: 'ACTIVE', meal_plan_id: 3 });
    assert.equal(r.status, 200); assert.equal(r.body.student.phone, '+250788999000');
    assert.equal(r.body.student.meal_plan_id, 1);
  });

  test('malicious input is handled safely', async () => {
    const inj = await admin.get(`/api/admin/students?q=${encodeURIComponent("' OR 1=1; DROP TABLE students; --")}`);
    assert.equal(inj.status, 200); assert.equal(inj.body.rows.length, 0);
    assert.ok((await db.get('SELECT COUNT(*) c FROM students')).c > 0);
    assert.equal((await admin.get('/api/admin/students/abc')).status, 400);
    assert.equal((await admin.get('/api/admin/students/99999')).status, 404);
    const badJson = await admin.post('/api/admin/payments').set('Content-Type', 'application/json').send('{"broken":');
    assert.equal(badJson.status, 400);
    const huge = await admin.post('/api/admin/students').send({ ...newStudent(30), photo_data: `data:image/png;base64,${'A'.repeat(500000)}` });
    assert.equal(huge.status, 413);
    const svg = await admin.post('/api/admin/students').send({ ...newStudent(31), photo_data: 'data:image/svg+xml;base64,PHN2Zz4=' });
    assert.equal(svg.status, 400);
    const xss = await admin.post('/api/admin/students').send({ ...newStudent(32), full_name: '<script>alert(1)</script>' });
    assert.equal(xss.status, 201); // stored as text; React escapes it on render
  });

  test('CSV export neutralises spreadsheet formulas', async () => {
    await admin.post('/api/admin/students').send({ ...newStudent(33), full_name: '=HYPERLINK("http://evil")' });
    const csv = await admin.get('/api/admin/students?q=HYPERLINK');
    assert.equal(csv.body.rows.length, 1);
    const { toCsv } = require('../src/utils/export');
    const out = toCsv({ columns: [{ key: 'n', label: 'N' }], rows: [{ n: '=1+1' }], summary: [] }, 'RWF');
    assert.match(out, /'=1\+1/);
  });

  test('unknown API routes return JSON 404', async () => {
    const r = await admin.get('/api/does-not-exist');
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'NOT_FOUND');
  });

  test('admin cannot deactivate themselves; deactivated staff are signed out', async () => {
    const me = (await db.get(`SELECT id FROM users WHERE email='admin@test.rw'`)).id;
    assert.equal((await admin.patch(`/api/admin/users/${me}`).send({ is_active: false })).status, 400);
    const u = await admin.post('/api/admin/users').send({ full_name: 'Temp Staff', email: 'temp@test.rw', role: 'STAFF', password: 'Temp@2026x' });
    assert.equal(u.status, 201);
    const t = client(app, T.lunch); await t.login('temp@test.rw', 'Temp@2026x');
    assert.equal((await t.get('/api/staff/scan/status')).status, 200);
    await admin.patch(`/api/admin/users/${u.body.user.id}`).send({ is_active: false, reason: 'Contract ended' });
    assert.equal((await t.get('/api/staff/scan/status')).status, 401);
    assert.equal((await client(app).post('/api/auth/login').send({ email: 'temp@test.rw', password: 'Temp@2026x' })).status, 401);
  });

  test('audit log records who did what', async () => {
    const r = await admin.get('/api/admin/audit?action=PAYMENT_RECORDED');
    assert.ok(r.body.total >= 5);
    assert.ok(r.body.rows.every((x) => x.user_label.includes('Test Admin')));
  });
});

// ------------------------------------------------------------------ DB INTEGRITY
describe('Database integrity', () => {
  test('every constraint is validated and no row violates a foreign key', async () => {
    assert.deepEqual(await db.all(`SELECT conname FROM pg_constraint
      WHERE connamespace = current_schema()::regnamespace AND NOT convalidated`), []);
    // Referential integrity: no orphaned references in the busiest relationships.
    assert.deepEqual(await db.all(`SELECT m.id FROM meal_records m LEFT JOIN students s ON s.id = m.student_id WHERE s.id IS NULL`), []);
    assert.deepEqual(await db.all(`SELECT p.id FROM payments p LEFT JOIN subscriptions s ON s.id = p.subscription_id WHERE s.id IS NULL`), []);
  });
  test('stored amount_paid always equals the sum of completed payments', async () => {
    const bad = (await db.all(`SELECT sub.id FROM subscriptions sub LEFT JOIN payments p ON p.subscription_id = sub.id AND p.status = 'COMPLETED'
      GROUP BY sub.id HAVING sub.amount_paid != COALESCE(SUM(p.amount), 0)`));
    assert.deepEqual(bad, []);
  });
  test('no duplicate meals per student/day/type; attendance matches meals', async () => {
    assert.deepEqual((await db.all(`SELECT student_id, meal_date, meal_type FROM meal_records GROUP BY 1,2,3 HAVING COUNT(*) > 1`)), []);
    const mismatch = (await db.all(`SELECT a.id FROM attendance a WHERE a.lunch_served != EXISTS (SELECT 1 FROM meal_records m WHERE m.student_id=a.student_id AND m.meal_date=a.attend_date AND m.meal_type='LUNCH')
      OR a.dinner_served != EXISTS (SELECT 1 FROM meal_records m WHERE m.student_id=a.student_id AND m.meal_date=a.attend_date AND m.meal_type='DINNER')`));
    assert.deepEqual(mismatch, []);
  });
  test('database refuses a duplicate meal even if code is bypassed', async () => {
    const m = (await db.get('SELECT * FROM meal_records LIMIT 1'));
    await assert.rejects(() => db.run(`INSERT INTO meal_records (student_id, meal_date, meal_type, served_at, staff_user_id) VALUES (?, ?, ?, ?, ?)`, [m.student_id, m.meal_date, m.meal_type, m.served_at, m.staff_user_id]), { code: '23505' }); // unique_violation
    await assert.rejects(() => db.run('UPDATE subscriptions SET amount_paid = amount_due + 1 WHERE id = (SELECT MIN(id) FROM subscriptions)'), { code: '23514' }); // check_violation
  });
});

describe('Session probe', () => {
  test('GET /api/auth/session returns user or null without erroring', async () => {
    const anon = await request(app).get('/api/auth/session');
    assert.equal(anon.status, 200); assert.equal(anon.body.user, null);
    const c = client(app); await c.login('staff@test.rw', 'Staff@2026');
    const me = await c.get('/api/auth/session');
    assert.equal(me.status, 200); assert.equal(me.body.user.role, 'STAFF'); assert.equal(me.body.user.session_id, undefined); assert.equal(me.body.user.password_hash, undefined);
  });
});

describe('QR secret rotation', () => {
  test('an unreadable stored code is replaced automatically, and the old one stops scanning', async () => {
    const st = (await db.get(`SELECT s.id FROM students s JOIN qr_tokens q ON q.student_id = s.id AND q.revoked_at IS NULL WHERE s.status = 'ACTIVE' LIMIT 1`));
    assert.ok(st, 'needs an active student with a live code');
    const before = (await admin.get(`/api/admin/students/${st.id}/qr`)).body;
    // Simulate encryption with a different secret.
    await db.run(`UPDATE qr_tokens SET token_enc = 'AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA.AAAA' WHERE student_id = ? AND revoked_at IS NULL`, [st.id]);
    const after = await admin.get(`/api/admin/students/${st.id}/qr`);
    assert.equal(after.status, 200);
    assert.notEqual(after.body.payload, before.payload);
    assert.match(after.body.image, /^data:image\/png;base64,/);
    assert.equal((await db.get(`SELECT COUNT(*) c FROM qr_tokens WHERE student_id = ? AND revoked_at IS NULL`, [st.id])).c, 1);
    const log = (await db.get(`SELECT reason FROM audit_logs WHERE action = 'QR_REGENERATED' AND entity_id = ? ORDER BY id DESC LIMIT 1`, [String(st.id)]));
    assert.match(log.reason, /unreadable/);
    const old = await staff.post('/api/staff/scan').send({ payload: before.payload });
    assert.equal(old.body.result, 'INVALID_QR');
  });
});

describe('Organizations and platform administration', () => {
  let platform;
  let tenantAdmin;
  let organization;
  let tenantDb;

  before(async () => {
    const systemDb = getSystemDb();
    await systemDb.run(`INSERT INTO users (public_id, email, password_hash, role_id, full_name)
      VALUES ('PLATFORM-TEST', 'platform@test.rw', ?, 1, 'Platform Test Admin')`, [hashPassword('Platform@2026')]);
    platform = client(app);
    await platform.login('platform@test.rw', 'Platform@2026', 'platform');
  });

  test('platform creates an isolated organization with its first administrator', async () => {
    const created = await platform.post('/api/platform/organizations').send({
      name: 'Tenant B', slug: 'tenant-b', admin_full_name: 'Tenant B Admin',
      admin_email: 'admin@tenant-b.test', admin_password: 'TenantB@2026',
    });
    assert.equal(created.status, 201);
    organization = created.body.organization;
    tenantDb = getOrganizationDb(organization);
    assert.equal((await tenantDb.get('SELECT COUNT(*) c FROM students')).c, 0);
    assert.equal((await tenantDb.get('SELECT COUNT(*) c FROM meal_plans')).c, 3);

    tenantAdmin = client(app);
    await tenantAdmin.login('admin@tenant-b.test', 'TenantB@2026', organization.slug);
    assert.equal((await tenantAdmin.get('/api/admin/students')).body.total, 0);
    assert.equal((await admin.get('/api/platform/organizations')).status, 403);
  });

  test('student registration and tenant admin data stay in the selected database', async () => {
    const registered = await client(app).post('/api/auth/register').send({
      ...newStudent(99), password: 'Student@2026', organization_slug: organization.slug,
    });
    assert.equal(registered.status, 201);
    const tenantStudents = await tenantAdmin.get('/api/admin/students');
    assert.equal(tenantStudents.body.total, 1);
    const defaultCount = (await db.get('SELECT COUNT(*) c FROM students')).c;
    assert.ok(defaultCount > 1);

    const forcedHeader = await tenantAdmin.get('/api/admin/students').set('X-Organization', 'default');
    assert.equal(forcedHeader.body.total, 1, 'tenant session routing cannot be changed by a request header');
    const crossOrg = await tenantAdmin.get('/api/admin/students').set('X-Organization', organization.slug);
    assert.equal(crossOrg.body.total, 1);
  });

  test('platform admin can manage a selected tenant and reset only its operational data', async () => {
    const tenantRows = await platform.get('/api/admin/students').set('X-Organization', organization.slug);
    assert.equal(tenantRows.status, 200);
    assert.equal(tenantRows.body.total, 1);
    const tenantExport = await platform.get(`/api/admin/reports/monthly?month=2026-12&format=csv&organization_slug=${organization.slug}`);
    assert.equal(tenantExport.status, 200);
    assert.match(tenantExport.headers['content-disposition'], /attachment; filename="monthly-2026-12\.csv"/);
    assert.match(tenantExport.headers['content-type'], /text\/csv/);
    assert.equal((await tenantAdmin.post('/api/admin/payment-plans').send({
      month: '2026-12', due_date: '2026-12-20', grace_days: 5,
    })).status, 201);
    const pending = (await tenantDb.get("SELECT id FROM students WHERE email = 'student99@test.rw'"));
    assert.ok(pending);
    const tenantStudent = client(app);
    await tenantStudent.login('student99@test.rw', 'Student@2026', organization.slug);
    assert.equal((await tenantAdmin.post(`/api/admin/students/${pending.id}/status`).send({ status: 'APPROVED' })).status, 200);
    const payment = await tenantAdmin.post('/api/admin/payments').send({
      student_id: pending.id, month: '2026-12', amount: 30000, method: 'CASH', paid_on: '2026-12-10',
    });
    assert.equal(payment.status, 201);
    tenantAdmin.setNow(at('2026-12-13', '12:00'));
    const qr = await tenantAdmin.get(`/api/admin/students/${pending.id}/qr`);
    const scan = await tenantAdmin.post('/api/staff/scan').send({ payload: qr.body.payload });
    assert.equal(scan.body.result, 'APPROVED');
    assert.equal(scan.body.approved, true);
    assert.equal(scan.body.meal_type, 'LUNCH');
    assert.ok(scan.body.meal_record_id);
    const changedSettings = await platform.patch('/api/admin/settings').set('X-Organization', organization.slug)
      .send({ institution_name: 'Tenant B Dining', reason: 'Platform admin management test.' });
    assert.equal(changedSettings.status, 200);
    assert.equal((await tenantDb.get("SELECT value FROM settings WHERE key='institution_name'")).value, '"Tenant B Dining"');
    const orgRows = await platform.get('/api/platform/organizations');
    assert.equal(orgRows.body.rows.find((row) => row.id === organization.id).admins, 1);

    const rejectedReset = await platform.post(`/api/platform/organizations/${organization.id}/reset`).send({
      confirmation: 'wrong-slug', reason: 'Should not clear data.',
    });
    assert.equal(rejectedReset.status, 400);
    assert.equal((await tenantDb.get('SELECT COUNT(*) c FROM students')).c, 1);
    const reset = await platform.post(`/api/platform/organizations/${organization.id}/reset`).send({
      confirmation: organization.slug, reason: 'Reset isolated tenant for test.',
    });
    assert.equal(reset.status, 200);
    assert.equal(reset.body.deleted.students, 1);
    assert.equal(reset.body.deleted.payments, 1);
    assert.equal(reset.body.deleted.meal_records, 1);
    assert.equal(reset.body.deleted.scan_attempts, 1);
    assert.equal(reset.body.deleted.attendance, 1);
    assert.equal(reset.body.deleted.qr_tokens, 1);
    assert.equal(reset.body.deleted.subscriptions, 1);
    assert.equal(reset.body.deleted.student_sessions, 1);
    assert.equal((await tenantDb.get('SELECT COUNT(*) c FROM students')).c, 0);
    assert.equal((await tenantDb.get(`SELECT COUNT(*) c FROM users u WHERE u.email='admin@tenant-b.test'`)).c, 1);
    assert.equal((await tenantDb.get('SELECT COUNT(*) c FROM meal_plans')).c, 3);
    assert.equal((await tenantDb.get("SELECT value FROM settings WHERE key='institution_name'")).value, '"Tenant B Dining"');
    assert.equal((await tenantAdmin.get('/api/admin/students')).status, 200);
    assert.equal((await tenantStudent.get('/api/me/student/overview')).status, 401);
    assert.equal((await getSystemDb().get('SELECT COUNT(*) c FROM session_routes WHERE org_id = ?', [organization.id])).c, 1);
    const auditRows = await platform.get('/api/platform/audit');
    assert.ok(auditRows.body.rows.some((row) => row.action === 'ORGANIZATION_RESET_COMPLETED'));
  });

  test('deactivation revokes tenant sessions and reactivation permits a new sign-in', async () => {
    assert.equal((await platform.patch(`/api/platform/organizations/${organization.id}`).send({ is_active: false })).status, 200);
    assert.equal((await tenantAdmin.get('/api/admin/students')).status, 401);
    assert.equal((await platform.patch(`/api/platform/organizations/${organization.id}`).send({ is_active: true })).status, 200);
    const renewed = client(app);
    await renewed.login('admin@tenant-b.test', 'TenantB@2026', organization.slug);
    assert.equal((await renewed.get('/api/admin/students')).status, 200);
    assert.deepEqual(await tenantDb.all(`SELECT conname FROM pg_constraint WHERE connamespace = current_schema()::regnamespace AND NOT convalidated`), []);
  });
});
