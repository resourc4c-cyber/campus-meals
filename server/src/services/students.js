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

function assertUnique({ email, student_number: num }, excludeStudentId = null) {
  const db = getDb();
  const s = db.prepare(`SELECT id, email, student_number FROM students WHERE (email = ? OR student_number = ?) AND id IS NOT ?`)
    .get(email, num, excludeStudentId);
  if (s) {
    if (s.student_number.toLowerCase() === String(num).toLowerCase()) throw conflict(`Student ID ${num} is already registered.`, { field: 'student_number' });
    throw conflict(`The email ${email} is already registered.`, { field: 'email' });
  }
  const excludeUser = excludeStudentId ? db.prepare('SELECT user_id FROM students WHERE id = ?').get(excludeStudentId)?.user_id : null;
  const u = db.prepare('SELECT id FROM users WHERE email = ? AND id IS NOT ?').get(email, excludeUser);
  if (u) throw conflict(`The email ${email} is already used by another account.`, { field: 'email' });
}

function assertPlan(mealPlanId) {
  const plan = getDb().prepare('SELECT * FROM meal_plans WHERE id = ? AND is_active = 1').get(mealPlanId);
  if (!plan) throw badRequest('Choose an available meal plan.', { field: 'meal_plan_id' });
}

/**
 * Create a student + login account.
 * Self-registration: status PENDING, student chooses the password.
 * Admin registration: status APPROVED by default, a temporary password is generated and returned once.
 */
function create(data, actor, { ip, now, selfRegistered = false, password }) {
  const db = getDb();
  assertUnique(data);
  assertPlan(data.meal_plan_id);
  const today = localParts(now, settings.get('timezone')).date;
  const plainPassword = password || tempPassword();
  const status = selfRegistered ? 'PENDING' : (data.status || 'APPROVED');
  if (!['PENDING', 'APPROVED'].includes(status)) throw badRequest('New students start as pending or approved.');

  return db.transaction(() => {
    const userInfo = db.prepare(`INSERT INTO users (public_id, email, password_hash, role_id, full_name, phone) VALUES (?, ?, ?, 3, ?, ?)`)
      .run(`USR-${randomCode(10)}`, data.email, hashPassword(plainPassword), data.full_name, data.phone);
    const internalId = `STU-${randomCode(8)}`;
    const info = db.prepare(`INSERT INTO students (internal_id, user_id, student_number, full_name, phone, email, gender, faculty, program,
        year_of_study, registration_date, meal_plan_id, status, photo_data, emergency_name, emergency_phone, approved_by, approved_at)
      VALUES (@internal_id, @user_id, @student_number, @full_name, @phone, @email, @gender, @faculty, @program,
        @year_of_study, @registration_date, @meal_plan_id, @status, @photo_data, @emergency_name, @emergency_phone, @approved_by, @approved_at)`).run({
      internal_id: internalId, user_id: userInfo.lastInsertRowid, ...pick(data), registration_date: data.registration_date || today,
      status, approved_by: status === 'APPROVED' ? actor?.id ?? null : null, approved_at: status === 'APPROVED' ? now.toISOString() : null,
    });
    const id = Number(info.lastInsertRowid);
    if (status === 'APPROVED') billCurrentAndFuture(id, now);
    audit.log({ actor, ip, action: selfRegistered ? 'STUDENT_SELF_REGISTERED' : 'STUDENT_REGISTERED', entityType: 'student', entityId: id,
      newValues: { student_number: data.student_number, full_name: data.full_name, status } });
    if (selfRegistered) {
      const admins = db.prepare(`SELECT u.id FROM users u WHERE u.role_id = 1 AND u.is_active = 1`).all();
      for (const a of admins) {
        notify(a.id, { type: 'REGISTRATION_PENDING', title: 'New registration awaiting approval', message: `${data.full_name} (${data.student_number}) registered and is waiting for approval.` });
      }
    }
    return { student: getById(id), temporary_password: selfRegistered ? undefined : plainPassword };
  })();
}

function pick(data) {
  const out = {};
  for (const f of STUDENT_FIELDS) out[f] = data[f] === undefined ? null : data[f];
  return out;
}

/** Bill the student for the current month and any future months that already have a plan. */
function billCurrentAndFuture(studentId, now) {
  const db = getDb();
  const month = localParts(now, settings.get('timezone')).month;
  const plans = db.prepare(`SELECT * FROM payment_plans WHERE month >= ? AND is_active = 1`).all(month);
  for (const p of plans) payments.ensureSubscription(studentId, p, now);
}

function update(id, data, actor, { ip, reason }) {
  const db = getDb();
  const before = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
  if (!before) throw notFound('Student not found.');
  const next = { ...before, ...data };
  assertUnique(next, id);
  if (data.meal_plan_id && data.meal_plan_id !== before.meal_plan_id) assertPlan(data.meal_plan_id);
  const changed = Object.keys(data).filter((k) => STUDENT_FIELDS.includes(k) && data[k] !== before[k]);
  if (!changed.length) return getById(id);
  db.transaction(() => {
    db.prepare(`UPDATE students SET student_number=@student_number, full_name=@full_name, phone=@phone, email=@email, gender=@gender,
      faculty=@faculty, program=@program, year_of_study=@year_of_study, registration_date=@registration_date, meal_plan_id=@meal_plan_id,
      photo_data=@photo_data, emergency_name=@emergency_name, emergency_phone=@emergency_phone,
      updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=@id`).run({ ...pick(next), id });
    db.prepare(`UPDATE users SET email = ?, full_name = ?, phone = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`)
      .run(next.email, next.full_name, next.phone, before.user_id);
    const redact = (o) => Object.fromEntries(changed.map((k) => [k, k === 'photo_data' ? (o[k] ? '[photo]' : null) : o[k]]));
    audit.log({ actor, ip, reason, action: 'STUDENT_UPDATED', entityType: 'student', entityId: id, oldValues: redact(before), newValues: redact(next) });
  })();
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

function setStatus(id, status, actor, { ip, reason, now }) {
  const db = getDb();
  const s = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
  if (!s) throw notFound('Student not found.');
  if (s.status === status) return getById(id);
  if (!TRANSITIONS[s.status].includes(status)) {
    throw badRequest(`A ${s.status.toLowerCase()} student cannot be moved to ${status.toLowerCase()}.`);
  }
  db.transaction(() => {
    const approving = status === 'APPROVED' && ['PENDING', 'REJECTED'].includes(s.status);
    db.prepare(`UPDATE students SET status = ?, approved_by = COALESCE(?, approved_by), approved_at = COALESCE(?, approved_at),
      updated_at = ? WHERE id = ?`).run(status, approving ? actor.id : null, approving ? now.toISOString() : null, now.toISOString(), id);
    db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(status === 'REJECTED' ? 0 : 1, s.user_id);
    if (['APPROVED', 'ACTIVE'].includes(status)) billCurrentAndFuture(id, now);
    if (status === 'ACTIVE') qr.ensure(id, actor, now);
    if (['INACTIVE', 'SUSPENDED'].includes(status)) {
      db.prepare(`UPDATE qr_tokens SET revoked_at = ?, revoke_reason = ? WHERE student_id = ? AND revoked_at IS NULL`)
        .run(now.toISOString(), `Account ${status.toLowerCase()}`, id);
    }
    audit.log({ actor, ip, reason, action: 'STUDENT_STATUS_CHANGED', entityType: 'student', entityId: id, oldValues: { status: s.status }, newValues: { status } });
    const messages = {
      APPROVED: ['Registration approved', 'Your registration was approved. Pay your monthly meal fee to activate your account and get your QR code.'],
      ACTIVE: ['Account active', 'Your meal account is active. Show your QR code at the cafeteria.'],
      INACTIVE: ['Account deactivated', `Your meal account was deactivated.${reason ? ` Reason: ${reason}` : ''}`],
      SUSPENDED: ['Account suspended', `Your meal account was suspended.${reason ? ` Reason: ${reason}` : ''}`],
    };
    if (messages[status]) notify(s.user_id, { type: 'ACCOUNT_STATUS', title: messages[status][0], message: messages[status][1] });
  })();
  return getById(id);
}

function getById(id) {
  const db = getDb();
  const s = db.prepare(`SELECT s.*, mp.name AS meal_plan_name, mp.code AS meal_plan_code, mp.includes_lunch, mp.includes_dinner, mp.monthly_fee,
      u.last_login_at, u.is_active AS login_active, ab.full_name AS approved_by_name
    FROM students s JOIN meal_plans mp ON mp.id = s.meal_plan_id JOIN users u ON u.id = s.user_id
    LEFT JOIN users ab ON ab.id = s.approved_by WHERE s.id = ?`).get(id);
  if (!s) throw notFound('Student not found.');
  const token = qr.liveToken(id);
  s.qr = token ? { hint: token.token_hint, issued_at: token.created_at, expires_at: token.expires_at } : null;
  return s;
}

function detail(id, now) {
  const db = getDb();
  const s = getById(id);
  const subscriptions = db.prepare(`SELECT sub.*, p.month, p.title, p.due_date, p.grace_days, (sub.amount_due - sub.amount_paid) AS balance
    FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id WHERE sub.student_id = ? ORDER BY p.month DESC`).all(id);
  const paymentRows = db.prepare(`SELECT pay.*, p.month, u.full_name AS recorded_by_name FROM payments pay
    JOIN subscriptions sub ON sub.id = pay.subscription_id JOIN payment_plans p ON p.id = sub.payment_plan_id
    JOIN users u ON u.id = pay.recorded_by WHERE pay.student_id = ? ORDER BY pay.paid_on DESC, pay.id DESC`).all(id);
  const meals = db.prepare(`SELECT m.*, u.full_name AS staff_name FROM meal_records m JOIN users u ON u.id = m.staff_user_id
    WHERE m.student_id = ? ORDER BY m.served_at DESC LIMIT 60`).all(id);
  const month = localParts(now, settings.get('timezone')).month;
  const current = subscriptions.find((x) => x.month === month) || null;
  const mealStats = db.prepare(`SELECT COUNT(*) total, SUM(meal_type='LUNCH') lunches, SUM(meal_type='DINNER') dinners
    FROM meal_records WHERE student_id = ? AND substr(meal_date,1,7) = ?`).get(id, month);
  return { student: s, subscriptions, payments: paymentRows, meals, current_subscription: current, month_meal_stats: mealStats, current_month: month };
}

function list({ q, faculty, program, status, mealPlanId, paymentStatus, month, year, page = 1, pageSize = 25, sort = 'name', dir = 'asc' }, now) {
  const where = [];
  const params = {};
  const m = month || localParts(now, settings.get('timezone')).month;
  params.month = m;
  if (q) { where.push('(s.full_name LIKE @q OR s.student_number LIKE @q OR s.phone LIKE @q OR s.email LIKE @q)'); params.q = `%${q}%`; }
  if (faculty) { where.push('s.faculty = @faculty'); params.faculty = faculty; }
  if (program) { where.push('s.program LIKE @program'); params.program = `%${program}%`; }
  if (status) { where.push('s.status = @status'); params.status = status; }
  if (mealPlanId) { where.push('s.meal_plan_id = @mealPlanId'); params.mealPlanId = mealPlanId; }
  if (year) { where.push('s.year_of_study = @year'); params.year = year; }
  if (paymentStatus === 'NO_BILL') where.push('sub.id IS NULL');
  else if (paymentStatus) { where.push('sub.status = @paymentStatus'); params.paymentStatus = paymentStatus; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const cols = { name: 's.full_name', student_number: 's.student_number', faculty: 's.faculty', registered: 's.registration_date', status: 's.status', balance: 'balance' };
  const order = `${cols[sort] || 's.full_name'} ${dir === 'desc' ? 'DESC' : 'ASC'}, s.id ASC`;
  const base = `FROM students s JOIN meal_plans mp ON mp.id = s.meal_plan_id
    LEFT JOIN payment_plans p ON p.month = @month
    LEFT JOIN subscriptions sub ON sub.student_id = s.id AND sub.payment_plan_id = p.id ${w}`;
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) c ${base}`).get(params).c;
  const rows = db.prepare(`SELECT s.id, s.internal_id, s.student_number, s.full_name, s.phone, s.email, s.gender, s.faculty, s.program,
      s.year_of_study, s.registration_date, s.status, s.photo_data, mp.name AS meal_plan_name,
      sub.status AS payment_status, sub.amount_due, sub.amount_paid, COALESCE(sub.amount_due - sub.amount_paid, 0) AS balance
    ${base} ORDER BY ${order} LIMIT @limit OFFSET @offset`).all({ ...params, limit: pageSize, offset: (page - 1) * pageSize });
  const faculties = db.prepare('SELECT DISTINCT faculty FROM students ORDER BY faculty').all().map((r) => r.faculty);
  const statusCounts = Object.fromEntries(db.prepare('SELECT status, COUNT(*) c FROM students GROUP BY status').all().map((r) => [r.status, r.c]));
  return { rows, total, page, pageSize, month: m, faculties, status_counts: statusCounts };
}

function resetPassword(id, actor, { ip, now }) {
  const db = getDb();
  const s = db.prepare('SELECT user_id, full_name FROM students WHERE id = ?').get(id);
  if (!s) throw notFound('Student not found.');
  const pwd = tempPassword();
  db.prepare('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').run(hashPassword(pwd), s.user_id);
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now.toISOString(), s.user_id);
  audit.log({ actor, ip, action: 'PASSWORD_RESET', entityType: 'student', entityId: id });
  return { temporary_password: pwd };
}

module.exports = { create, update, setStatus, getById, detail, list, resetPassword, billCurrentAndFuture, TRANSITIONS };
