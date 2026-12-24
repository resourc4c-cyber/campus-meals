'use strict';
const { getDb } = require('../db');
const audit = require('./audit');
const qr = require('./qr');
const payments = require('./payments');
const { notify } = require('./notifications');
const settings = require('./settings');
const { hashPassword, randomCode } = require('../utils/crypto');
const { localParts } = require('../utils/time');
const { badRequest, conflict, notFound } = require('../utils/errors');

const STUDENT_FIELDS = ['full_name', 'student_number', 'phone', 'email', 'gender', 'faculty', 'program',
  'year_of_study', 'registration_date', 'meal_plan_id', 'photo_data', 'emergency_name', 'emergency_phone'];

function tempPassword() {
  return `Meal-${randomCode(4)}-${randomCode(4)}`;
}

async function assertUnique({ email, student_number: num }, excludeStudentId = null) {
  const db = getDb();
  const s = excludeStudentId == null
    ? await db.get('SELECT id, email, student_number FROM students WHERE lower(email) = lower(?) OR lower(student_number) = lower(?)', [email, num])
    : await db.get('SELECT id, email, student_number FROM students WHERE (lower(email) = lower(?) OR lower(student_number) = lower(?)) AND id <> ?', [email, num, excludeStudentId]);
  if (s) {
    if (s.student_number.toLowerCase() === String(num).toLowerCase()) throw conflict(`Student ID ${num} is already registered.`, { field: 'student_number' });
    throw conflict(`The email ${email} is already registered.`, { field: 'email' });
  }
  const excludeUser = excludeStudentId ? (await db.get('SELECT user_id FROM students WHERE id = ?', [excludeStudentId]))?.user_id : null;
  const u = excludeUser == null
    ? await db.get('SELECT id FROM users WHERE lower(email) = lower(?)', [email])
    : await db.get('SELECT id FROM users WHERE lower(email) = lower(?) AND id <> ?', [email, excludeUser]);
  if (u) throw conflict(`The email ${email} is already used by another account.`, { field: 'email' });
}

async function assertPlan(mealPlanId) {
  const plan = await getDb().get('SELECT * FROM meal_plans WHERE id = ? AND is_active', [mealPlanId]);
  if (!plan) throw badRequest('Choose an available meal plan.', { field: 'meal_plan_id' });
}

/**
 * Create a student + login account.
 * Self-registration: status PENDING, student chooses the password.
 * Admin registration: status APPROVED by default, a temporary password is generated and returned once.
 */
async function create(data, actor, { ip, now, selfRegistered = false, password }) {
  const db = getDb();
  await assertUnique(data);
  await assertPlan(data.meal_plan_id);
  const today = localParts(now, await settings.get('timezone')).date;
  const plainPassword = password || tempPassword();
  const status = selfRegistered ? 'PENDING' : (data.status || 'APPROVED');
  if (!['PENDING', 'APPROVED'].includes(status)) throw badRequest('New students start as pending or approved.');
  const passwordHash = hashPassword(plainPassword);

  return db.transaction(async () => {
    const userInfo = await db.get('INSERT INTO users (public_id, email, password_hash, role_id, full_name, phone) VALUES (?, ?, ?, 3, ?, ?) RETURNING id',
      [`USR-${randomCode(10)}`, data.email, passwordHash, data.full_name, data.phone]);
    const internalId = `STU-${randomCode(8)}`;
    const info = await db.get(`INSERT INTO students (internal_id, user_id, student_number, full_name, phone, email, gender, faculty, program,
        year_of_study, registration_date, meal_plan_id, status, photo_data, emergency_name, emergency_phone, approved_by, approved_at)
      VALUES (@internal_id, @user_id, @student_number, @full_name, @phone, @email, @gender, @faculty, @program,
        @year_of_study, @registration_date, @meal_plan_id, @status, @photo_data, @emergency_name, @emergency_phone, @approved_by, @approved_at)
      RETURNING id`, {
      internal_id: internalId, user_id: userInfo.id, ...pick(data), registration_date: data.registration_date || today,
      status, approved_by: status === 'APPROVED' ? actor?.id ?? null : null, approved_at: status === 'APPROVED' ? now.toISOString() : null,
    });
    const id = info.id;
    if (status === 'APPROVED') await billCurrentAndFuture(id, now);
    await audit.log({ actor, ip, action: selfRegistered ? 'STUDENT_SELF_REGISTERED' : 'STUDENT_REGISTERED', entityType: 'student', entityId: id,
      newValues: { student_number: data.student_number, full_name: data.full_name, status } });
    if (selfRegistered) {
      const admins = await db.all('SELECT u.id FROM users u WHERE u.role_id = 1 AND u.is_active ORDER BY u.id');
      for (const a of admins) {
        await notify(a.id, { type: 'REGISTRATION_PENDING', title: 'New registration awaiting approval', message: `${data.full_name} (${data.student_number}) registered and is waiting for approval.` });
      }
    }
    return { student: await getById(id), temporary_password: selfRegistered ? undefined : plainPassword };
  });
}

function pick(data) {
  const out = {};
  for (const f of STUDENT_FIELDS) out[f] = data[f] === undefined ? null : data[f];
  return out;
}

/** Bill the student for the current month and any future months that already have a plan. */
async function billCurrentAndFuture(studentId, now) {
  const db = getDb();
  const month = localParts(now, await settings.get('timezone')).month;
  const plans = await db.all('SELECT * FROM payment_plans WHERE month >= ? AND is_active ORDER BY month', [month]);
  for (const p of plans) await payments.ensureSubscription(studentId, p, now);
}

async function update(id, data, actor, { ip, reason }) {
  const db = getDb();
  const before = await db.get('SELECT * FROM students WHERE id = ?', [id]);
  if (!before) throw notFound('Student not found.');
  const next = { ...before, ...data };
  await assertUnique(next, id);
  if (data.meal_plan_id && data.meal_plan_id !== before.meal_plan_id) await assertPlan(data.meal_plan_id);
  const changed = Object.keys(data).filter((k) => STUDENT_FIELDS.includes(k) && data[k] !== before[k]);
  if (!changed.length) return getById(id);
  await db.transaction(async () => {
    await db.run(`UPDATE students SET student_number=@student_number, full_name=@full_name, phone=@phone, email=@email, gender=@gender,
      faculty=@faculty, program=@program, year_of_study=@year_of_study, registration_date=@registration_date, meal_plan_id=@meal_plan_id,
      photo_data=@photo_data, emergency_name=@emergency_name, emergency_phone=@emergency_phone,
      updated_at=iso_now() WHERE id=@id`, { ...pick(next), id });
    await db.run('UPDATE users SET email = ?, full_name = ?, phone = ?, updated_at = iso_now() WHERE id = ?',
      [next.email, next.full_name, next.phone, before.user_id]);
    const redact = (o) => Object.fromEntries(changed.map((k) => [k, k === 'photo_data' ? (o[k] ? '[photo]' : null) : o[k]]));
    await audit.log({ actor, ip, reason, action: 'STUDENT_UPDATED', entityType: 'student', entityId: id, oldValues: redact(before), newValues: redact(next) });
  });
  return getById(id);
}

const TRANSITIONS = {
  PENDING: ['APPROVED', 'REJECTED'],
  APPROVED: ['ACTIVE', 'INACTIVE', 'SUSPENDED'],
  ACTIVE: ['INACTIVE', 'SUSPENDED'],
  INACTIVE: ['ACTIVE', 'APPROVED'],
  SUSPENDED: ['ACTIVE', 'INACTIVE'],
  REJECTED: ['APPROVED'],
};

async function setStatus(id, status, actor, { ip, reason, now }) {
  const db = getDb();
  const s = await db.get('SELECT * FROM students WHERE id = ?', [id]);
  if (!s) throw notFound('Student not found.');
  if (s.status === status) return getById(id);
  if (!TRANSITIONS[s.status].includes(status)) {
    throw badRequest(`A ${s.status.toLowerCase()} student cannot be moved to ${status.toLowerCase()}.`);
  }
  await db.transaction(async () => {
    const approving = status === 'APPROVED' && ['PENDING', 'REJECTED'].includes(s.status);
    await db.run(`UPDATE students SET status = ?, approved_by = COALESCE(?, approved_by), approved_at = COALESCE(?, approved_at),
      updated_at = ? WHERE id = ?`, [status, approving ? actor.id : null, approving ? now.toISOString() : null, now.toISOString(), id]);
    await db.run('UPDATE users SET is_active = ? WHERE id = ?', [status !== 'REJECTED', s.user_id]);
    if (['APPROVED', 'ACTIVE'].includes(status)) await billCurrentAndFuture(id, now);
    if (status === 'ACTIVE') await qr.ensure(id, actor, now);
    if (['INACTIVE', 'SUSPENDED'].includes(status)) {
      await db.run('UPDATE qr_tokens SET revoked_at = ?, revoke_reason = ? WHERE student_id = ? AND revoked_at IS NULL',
        [now.toISOString(), `Account ${status.toLowerCase()}`, id]);
    }
    await audit.log({ actor, ip, reason, action: 'STUDENT_STATUS_CHANGED', entityType: 'student', entityId: id, oldValues: { status: s.status }, newValues: { status } });
    const messages = {
      APPROVED: ['Registration approved', 'Your registration was approved. Pay your monthly meal fee to activate your account and get your QR code.'],
      ACTIVE: ['Account active', 'Your meal account is active. Show your QR code at the cafeteria.'],
      INACTIVE: ['Account deactivated', `Your meal account was deactivated.${reason ? ` Reason: ${reason}` : ''}`],
      SUSPENDED: ['Account suspended', `Your meal account was suspended.${reason ? ` Reason: ${reason}` : ''}`],
    };
    if (messages[status]) await notify(s.user_id, { type: 'ACCOUNT_STATUS', title: messages[status][0], message: messages[status][1] });
  });
  return getById(id);
}

async function getById(id) {
  const db = getDb();
  const s = await db.get(`SELECT s.*, mp.name AS meal_plan_name, mp.code AS meal_plan_code, mp.includes_lunch, mp.includes_dinner, mp.monthly_fee,
      u.last_login_at, u.is_active AS login_active, ab.full_name AS approved_by_name
    FROM students s JOIN meal_plans mp ON mp.id = s.meal_plan_id JOIN users u ON u.id = s.user_id
    LEFT JOIN users ab ON ab.id = s.approved_by WHERE s.id = ?`, [id]);
  if (!s) throw notFound('Student not found.');
  const token = await qr.liveToken(id);
  s.qr = token ? { hint: token.token_hint, issued_at: token.created_at, expires_at: token.expires_at } : null;
  return s;
}

async function detail(id, now) {
  const db = getDb();
  const s = await getById(id);
  const subscriptions = await db.all(`SELECT sub.*, p.month, p.title, p.due_date, p.grace_days, (sub.amount_due - sub.amount_paid) AS balance
    FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id WHERE sub.student_id = ? ORDER BY p.month DESC`, [id]);
  const paymentRows = await db.all(`SELECT pay.*, p.month, u.full_name AS recorded_by_name FROM payments pay
    JOIN subscriptions sub ON sub.id = pay.subscription_id JOIN payment_plans p ON p.id = sub.payment_plan_id
    JOIN users u ON u.id = pay.recorded_by WHERE pay.student_id = ? ORDER BY pay.paid_on DESC, pay.id DESC`, [id]);
  const meals = await db.all(`SELECT m.*, u.full_name AS staff_name FROM meal_records m JOIN users u ON u.id = m.staff_user_id
    WHERE m.student_id = ? ORDER BY m.served_at DESC LIMIT 60`, [id]);
  const month = localParts(now, await settings.get('timezone')).month;
  const current = subscriptions.find((x) => x.month === month) || null;
  const mealStats = await db.get(`SELECT COUNT(*) total, SUM((meal_type='LUNCH')::int) lunches, SUM((meal_type='DINNER')::int) dinners
    FROM meal_records WHERE student_id = ? AND substr(meal_date,1,7) = ?`, [id, month]);
  return { student: s, subscriptions, payments: paymentRows, meals, current_subscription: current, month_meal_stats: mealStats, current_month: month };
}

async function list({ q, faculty, program, status, mealPlanId, paymentStatus, month, year, page = 1, pageSize = 25, sort = 'name', dir = 'asc' }, now) {
  const where = [];
  const params = {};
  const m = month || localParts(now, await settings.get('timezone')).month;
  params.month = m;
  if (q) { where.push('(s.full_name ILIKE @q OR s.student_number ILIKE @q OR s.phone ILIKE @q OR s.email ILIKE @q)'); params.q = `%${q}%`; }
  if (faculty) { where.push('s.faculty = @faculty'); params.faculty = faculty; }
  if (program) { where.push('s.program ILIKE @program'); params.program = `%${program}%`; }
  if (status) { where.push('s.status = @status'); params.status = status; }
  if (mealPlanId) { where.push('s.meal_plan_id = @mealPlanId'); params.mealPlanId = mealPlanId; }
  if (year) { where.push('s.year_of_study = @year'); params.year = year; }
  if (paymentStatus === 'NO_BILL') where.push('sub.id IS NULL');
  else if (paymentStatus) { where.push('sub.status = @paymentStatus'); params.paymentStatus = paymentStatus; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  // Column names come from this fixed map, never from the request.
  const cols = { name: 's.full_name', student_number: 's.student_number', faculty: 's.faculty', registered: 's.registration_date', status: 's.status', balance: 'balance' };
  const order = `${cols[sort] || 's.full_name'} ${dir === 'desc' ? 'DESC' : 'ASC'}, s.id ASC`;
  const base = `FROM students s JOIN meal_plans mp ON mp.id = s.meal_plan_id
    LEFT JOIN payment_plans p ON p.month = @month
    LEFT JOIN subscriptions sub ON sub.student_id = s.id AND sub.payment_plan_id = p.id ${w}`;
  const db = getDb();
  const total = (await db.get(`SELECT COUNT(*) c ${base}`, params)).c;
  const rows = await db.all(`SELECT s.id, s.internal_id, s.student_number, s.full_name, s.phone, s.email, s.gender, s.faculty, s.program,
      s.year_of_study, s.registration_date, s.status, s.photo_data, mp.name AS meal_plan_name,
      sub.status AS payment_status, sub.amount_due, sub.amount_paid, COALESCE(sub.amount_due - sub.amount_paid, 0) AS balance
    ${base} ORDER BY ${order} LIMIT @limit OFFSET @offset`, { ...params, limit: pageSize, offset: (page - 1) * pageSize });
  const faculties = (await db.all('SELECT DISTINCT faculty FROM students ORDER BY faculty')).map((r) => r.faculty);
  const statusCounts = Object.fromEntries((await db.all('SELECT status, COUNT(*) c FROM students GROUP BY status')).map((r) => [r.status, r.c]));
  return { rows, total, page, pageSize, month: m, faculties, status_counts: statusCounts };
}

async function resetPassword(id, actor, { ip, now }) {
  const db = getDb();
  const s = await db.get('SELECT user_id, full_name FROM students WHERE id = ?', [id]);
  if (!s) throw notFound('Student not found.');
  const pwd = tempPassword();
  const passwordHash = hashPassword(pwd);
  await db.transaction(async () => {
    await db.run('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', [passwordHash, s.user_id]);
    await db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now.toISOString(), s.user_id]);
    await audit.log({ actor, ip, action: 'PASSWORD_RESET', entityType: 'student', entityId: id });
  });
  return { temporary_password: pwd };
}

module.exports = { create, update, setStatus, getById, detail, list, resetPassword, billCurrentAndFuture, TRANSITIONS };
