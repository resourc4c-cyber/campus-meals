'use strict';
const { getDb } = require('../db');
const settings = require('./settings');
const audit = require('./audit');
const qr = require('./qr');
const { notify, fmtMoney } = require('./notifications');
const { localParts, addDays, monthLabel } = require('../utils/time');
const { badRequest, conflict, notFound } = require('../utils/errors');
const { randomCode } = require('../utils/crypto');

// ---------------- Status rules ----------------
/**
 * PAID            paid everything due (or nothing is due, e.g. a waiver)
 * REFUNDED        had money, all of it was refunded, nothing currently paid
 * OVERDUE         balance remaining after due date + grace period
 * PARTIALLY_PAID  some money paid, balance remaining, still within grace
 * UNPAID          nothing paid, still within grace
 */
function computeStatus({ amount_due, amount_paid, amount_refunded, due_date, grace_days }, today) {
  if (amount_paid >= amount_due) return 'PAID';
  if (amount_paid === 0 && amount_refunded > 0) return 'REFUNDED';
  if (today > addDays(due_date, grace_days)) return 'OVERDUE';
  return amount_paid > 0 ? 'PARTIALLY_PAID' : 'UNPAID';
}

function today(now) {
  return localParts(now, settings.get('timezone')).date;
}

function recalc(subId, now) {
  const db = getDb();
  const row = db.prepare(`SELECT sub.*, p.due_date, p.grace_days FROM subscriptions sub
    JOIN payment_plans p ON p.id = sub.payment_plan_id WHERE sub.id = ?`).get(subId);
  const status = computeStatus(row, today(now));
  if (status !== row.status) {
    db.prepare(`UPDATE subscriptions SET status = ?, updated_at = ? WHERE id = ?`).run(status, now.toISOString(), subId);
  }
  return status;
}

/** Bring every stored status up to date (e.g. UNPAID -> OVERDUE when grace ends). */
function refreshStatuses(now) {
  const db = getDb();
  const t = today(now);
  const rows = db.prepare(`SELECT sub.id, sub.status, sub.amount_due, sub.amount_paid, sub.amount_refunded, p.due_date, p.grace_days
    FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id`).all();
  const upd = db.prepare('UPDATE subscriptions SET status = ?, updated_at = ? WHERE id = ?');
  let changed = 0;
  db.transaction(() => {
    for (const r of rows) {
      const s = computeStatus(r, t);
      if (s !== r.status) { upd.run(s, now.toISOString(), r.id); changed += 1; }
    }
  })();
  return changed;
}

// ---------------- Meal plan types ----------------
function listMealPlans() {
  return getDb().prepare(`SELECT mp.*, (SELECT COUNT(*) FROM students s WHERE s.meal_plan_id = mp.id AND s.status IN ('APPROVED','ACTIVE')) AS student_count
    FROM meal_plans mp ORDER BY mp.monthly_fee DESC`).all();
}

function updateMealPlan(id, data, actor, reason, ip) {
  const db = getDb();
  const before = db.prepare('SELECT * FROM meal_plans WHERE id = ?').get(id);
  if (!before) throw notFound('Meal plan not found.');
  const next = { ...before, ...data };
  if (!next.includes_lunch && !next.includes_dinner) throw badRequest('A plan must include lunch, dinner, or both.');
  db.prepare(`UPDATE meal_plans SET name = ?, monthly_fee = ?, includes_lunch = ?, includes_dinner = ?, is_active = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`)
    .run(next.name, next.monthly_fee, next.includes_lunch ? 1 : 0, next.includes_dinner ? 1 : 0, next.is_active ? 1 : 0, id);
  audit.log({ actor, ip, action: 'MEAL_PLAN_UPDATED', entityType: 'meal_plan', entityId: id, reason,
    oldValues: { name: before.name, monthly_fee: before.monthly_fee, includes_lunch: before.includes_lunch, includes_dinner: before.includes_dinner, is_active: before.is_active },
    newValues: { name: next.name, monthly_fee: next.monthly_fee, includes_lunch: next.includes_lunch ? 1 : 0, includes_dinner: next.includes_dinner ? 1 : 0, is_active: next.is_active ? 1 : 0 } });
  return db.prepare('SELECT * FROM meal_plans WHERE id = ?').get(id);
}

function createMealPlan(data, actor, ip) {
  const db = getDb();
  if (!data.includes_lunch && !data.includes_dinner) throw badRequest('A plan must include lunch, dinner, or both.');
  if (db.prepare('SELECT 1 FROM meal_plans WHERE code = ?').get(data.code)) throw conflict(`A plan with code ${data.code} already exists.`);
  const info = db.prepare(`INSERT INTO meal_plans (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES (?, ?, ?, ?, ?)`)
    .run(data.code, data.name, data.includes_lunch ? 1 : 0, data.includes_dinner ? 1 : 0, data.monthly_fee);
  audit.log({ actor, ip, action: 'MEAL_PLAN_CREATED', entityType: 'meal_plan', entityId: info.lastInsertRowid, newValues: data });
  return db.prepare('SELECT * FROM meal_plans WHERE id = ?').get(info.lastInsertRowid);
}

// ---------------- Billing months ("payment plans") ----------------
function listPlans() {
  return getDb().prepare(`
    SELECT p.*, COUNT(sub.id) AS students,
      COALESCE(SUM(sub.amount_due),0) AS total_due, COALESCE(SUM(sub.amount_paid),0) AS total_paid,
      SUM(sub.status = 'PAID') AS paid_count, SUM(sub.status = 'PARTIALLY_PAID') AS partial_count,
      SUM(sub.status = 'UNPAID') AS unpaid_count, SUM(sub.status = 'OVERDUE') AS overdue_count
    FROM payment_plans p LEFT JOIN subscriptions sub ON sub.payment_plan_id = p.id
    GROUP BY p.id ORDER BY p.month DESC`).all();
}

function planByMonth(month) {
  return getDb().prepare('SELECT * FROM payment_plans WHERE month = ?').get(month);
}

/** Create the student's bill for a month if they don't have one. Returns the subscription. */
function ensureSubscription(studentId, plan, now) {
  const db = getDb();
  let sub = db.prepare('SELECT * FROM subscriptions WHERE student_id = ? AND payment_plan_id = ?').get(studentId, plan.id);
  if (sub) return sub;
  const st = db.prepare(`SELECT s.meal_plan_id, mp.monthly_fee FROM students s JOIN meal_plans mp ON mp.id = s.meal_plan_id WHERE s.id = ?`).get(studentId);
  const status = computeStatus({ amount_due: st.monthly_fee, amount_paid: 0, amount_refunded: 0, due_date: plan.due_date, grace_days: plan.grace_days }, today(now));
  const info = db.prepare(`INSERT INTO subscriptions (student_id, payment_plan_id, meal_plan_id, amount_due, status) VALUES (?, ?, ?, ?, ?)`)
    .run(studentId, plan.id, st.meal_plan_id, st.monthly_fee, status);
  sub = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(info.lastInsertRowid);
  return sub;
}

function createPlan({ month, title, due_date, grace_days }, actor, ip, now) {
  const db = getDb();
  if (planByMonth(month)) throw conflict(`A payment plan for ${monthLabel(month)} already exists.`);
  if (due_date.slice(0, 7) !== month) throw badRequest('Due date must fall inside the plan month.');
  return db.transaction(() => {
    const info = db.prepare(`INSERT INTO payment_plans (month, title, due_date, grace_days, created_by) VALUES (?, ?, ?, ?, ?)`)
      .run(month, title || monthLabel(month), due_date, grace_days, actor.id);
    const plan = db.prepare('SELECT * FROM payment_plans WHERE id = ?').get(info.lastInsertRowid);
    const students = db.prepare(`SELECT id FROM students WHERE status IN ('APPROVED','ACTIVE')`).all();
    for (const s of students) ensureSubscription(s.id, plan, now);
    audit.log({ actor, ip, action: 'PAYMENT_PLAN_CREATED', entityType: 'payment_plan', entityId: plan.id,
      newValues: { month, title: plan.title, due_date, grace_days, students_billed: students.length } });
    return { ...plan, students_billed: students.length };
  })();
}

function updatePlan(id, data, actor, reason, ip, now) {
  const db = getDb();
  const before = db.prepare('SELECT * FROM payment_plans WHERE id = ?').get(id);
  if (!before) throw notFound('Payment plan not found.');
  const next = { ...before, ...data };
  if (next.due_date.slice(0, 7) !== before.month) throw badRequest('Due date must fall inside the plan month.');
  db.prepare('UPDATE payment_plans SET title = ?, due_date = ?, grace_days = ?, is_active = ? WHERE id = ?')
    .run(next.title, next.due_date, next.grace_days, next.is_active ? 1 : 0, id);
  audit.log({ actor, ip, action: 'PAYMENT_PLAN_UPDATED', entityType: 'payment_plan', entityId: id, reason,
    oldValues: { title: before.title, due_date: before.due_date, grace_days: before.grace_days, is_active: before.is_active },
    newValues: { title: next.title, due_date: next.due_date, grace_days: next.grace_days, is_active: next.is_active ? 1 : 0 } });
  refreshStatuses(now);
  return db.prepare('SELECT * FROM payment_plans WHERE id = ?').get(id);
}

// ---------------- Subscriptions (per-student balances) ----------------
function listSubscriptions({ month, status, q, faculty, page = 1, pageSize = 50, sort = 'name' }) {
  const where = [];
  const params = {};
  if (month) { where.push('p.month = @month'); params.month = month; }
  if (status) { where.push('sub.status = @status'); params.status = status; }
  if (faculty) { where.push('st.faculty = @faculty'); params.faculty = faculty; }
  if (q) { where.push('(st.full_name LIKE @q OR st.student_number LIKE @q OR st.phone LIKE @q)'); params.q = `%${q}%`; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order = { name: 'st.full_name ASC', balance: '(sub.amount_due - sub.amount_paid) DESC', status: 'sub.status ASC, st.full_name ASC', month: 'p.month DESC, st.full_name' }[sort] || 'st.full_name ASC';
  const db = getDb();
  const base = `FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id
    JOIN students st ON st.id = sub.student_id JOIN meal_plans mp ON mp.id = sub.meal_plan_id ${w}`;
  const total = db.prepare(`SELECT COUNT(*) c ${base}`).get(params).c;
  const totals = db.prepare(`SELECT COALESCE(SUM(sub.amount_due),0) due, COALESCE(SUM(sub.amount_paid),0) paid ${base}`).get(params);
  const rows = db.prepare(`SELECT sub.*, p.month, p.title AS plan_title, p.due_date, p.grace_days,
      st.full_name, st.student_number, st.faculty, st.phone, mp.name AS meal_plan_name,
      (sub.amount_due - sub.amount_paid) AS balance,
      CASE WHEN sub.amount_due = 0 THEN 100 ELSE ROUND(sub.amount_paid * 100.0 / sub.amount_due, 1) END AS percent_paid
    ${base} ORDER BY ${order} LIMIT @limit OFFSET @offset`).all({ ...params, limit: pageSize, offset: (page - 1) * pageSize });
  return { rows, total, page, pageSize, totals: { ...totals, balance: totals.due - totals.paid } };
}

function adjustSubscription(subId, amountDue, actor, reason, ip, now) {
  const db = getDb();
  const sub = db.prepare(`SELECT sub.*, st.full_name, p.month FROM subscriptions sub JOIN students st ON st.id = sub.student_id
    JOIN payment_plans p ON p.id = sub.payment_plan_id WHERE sub.id = ?`).get(subId);
  if (!sub) throw notFound('Billing record not found.');
  if (amountDue < sub.amount_paid) {
    throw badRequest(`Amount due cannot be less than what has already been paid (${fmtMoney(sub.amount_paid)}). Refund a payment first.`);
  }
  db.transaction(() => {
    db.prepare('UPDATE subscriptions SET amount_due = ?, updated_at = ? WHERE id = ?').run(amountDue, now.toISOString(), subId);
    recalc(subId, now);
    audit.log({ actor, ip, action: 'AMOUNT_DUE_CHANGED', entityType: 'subscription', entityId: subId, reason,
      oldValues: { student: sub.full_name, month: sub.month, amount_due: sub.amount_due },
      newValues: { student: sub.full_name, month: sub.month, amount_due: amountDue } });
  })();
  return db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(subId);
}

// ---------------- Payments ----------------
function recordPayment(input, actor, ip, now, idempotencyKey) {
  const db = getDb();
  if (idempotencyKey) {
    const existing = db.prepare('SELECT * FROM payments WHERE idempotency_key = ?').get(idempotencyKey);
    if (existing) return { payment: existing, replayed: true };
  }
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(input.student_id);
  if (!student) throw notFound('Student not found.');
  if (!['APPROVED', 'ACTIVE'].includes(student.status)) {
    throw badRequest(`Payments can only be recorded for approved or active students. This student is ${student.status.toLowerCase()}.`);
  }
  const plan = planByMonth(input.month);
  if (!plan) throw badRequest(`There is no payment plan for ${monthLabel(input.month)}. Create it under Payments > Monthly plans first.`);
  if (input.paid_on > today(now)) throw badRequest('Payment date cannot be in the future.');

  const reference = input.reference ? input.reference.trim() : `RCPT-${input.month.replace('-', '')}-${randomCode(6)}`;
  if (db.prepare('SELECT 1 FROM payments WHERE reference = ?').get(reference)) {
    throw conflict(`A payment with reference ${reference} has already been recorded. Check the payment history before recording it again.`);
  }

  return db.transaction(() => {
    const sub = ensureSubscription(student.id, plan, now);
    const balance = sub.amount_due - sub.amount_paid;
    if (balance <= 0) throw conflict(`${student.full_name} has already paid in full for ${monthLabel(plan.month)}.`);
    if (input.amount > balance) {
      throw badRequest(`Amount exceeds the remaining balance of ${fmtMoney(balance)} for ${monthLabel(plan.month)}.`);
    }
    const info = db.prepare(`INSERT INTO payments (subscription_id, student_id, amount, method, reference, paid_on, notes, recorded_by, idempotency_key)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(sub.id, student.id, input.amount, input.method, reference, input.paid_on, input.notes || null, actor.id, idempotencyKey || null);
    db.prepare('UPDATE subscriptions SET amount_paid = amount_paid + ?, updated_at = ? WHERE id = ?').run(input.amount, now.toISOString(), sub.id);
    const status = recalc(sub.id, now);

    // First qualifying payment activates an approved account and issues the QR code.
    const qualifies = status === 'PAID' || (status === 'PARTIALLY_PAID' && settings.get('allow_partial_payment_meals'));
    let activated = false;
    if (student.status === 'APPROVED' && qualifies) {
      db.prepare(`UPDATE students SET status = 'ACTIVE', updated_at = ? WHERE id = ?`).run(now.toISOString(), student.id);
      audit.log({ actor, ip, action: 'STUDENT_ACTIVATED', entityType: 'student', entityId: student.id, reason: 'Payment received', oldValues: { status: 'APPROVED' }, newValues: { status: 'ACTIVE' } });
      activated = true;
    }
    if (activated || student.status === 'ACTIVE') qr.ensure(student.id, actor, now);

    const payment = db.prepare('SELECT * FROM payments WHERE id = ?').get(info.lastInsertRowid);
    const remaining = balance - input.amount;
    audit.log({ actor, ip, action: 'PAYMENT_RECORDED', entityType: 'payment', entityId: payment.id,
      newValues: { student: student.full_name, month: plan.month, amount: input.amount, method: input.method, reference, status, remaining } });
    notify(student.user_id, {
      type: 'PAYMENT_RECORDED', title: 'Payment successfully recorded',
      message: `We received ${fmtMoney(input.amount)} for ${monthLabel(plan.month)} (ref ${reference}). ${remaining > 0 ? `Remaining balance: ${fmtMoney(remaining)}.` : 'Your month is fully paid.'}${activated ? ' Your account is now active and your meal QR code is ready.' : ''}`,
      channels: ['IN_APP', 'SMS'],
    });
    return { payment: { ...payment, subscription_status: status, remaining_balance: remaining, account_activated: activated }, replayed: false };
  })();
}

function refundPayment(paymentId, reason, actor, ip, now) {
  const db = getDb();
  const p = db.prepare(`SELECT pay.*, st.full_name, st.user_id FROM payments pay JOIN students st ON st.id = pay.student_id WHERE pay.id = ?`).get(paymentId);
  if (!p) throw notFound('Payment not found.');
  if (p.status === 'REFUNDED') throw conflict('This payment has already been refunded.');
  return db.transaction(() => {
    db.prepare(`UPDATE payments SET status = 'REFUNDED', refunded_by = ?, refunded_at = ?, refund_reason = ? WHERE id = ?`).run(actor.id, now.toISOString(), reason, paymentId);
    db.prepare(`UPDATE subscriptions SET amount_paid = amount_paid - ?, amount_refunded = amount_refunded + ?, updated_at = ? WHERE id = ?`)
      .run(p.amount, p.amount, now.toISOString(), p.subscription_id);
    const status = recalc(p.subscription_id, now);
    audit.log({ actor, ip, action: 'PAYMENT_REFUNDED', entityType: 'payment', entityId: paymentId, reason,
      oldValues: { status: 'COMPLETED', amount: p.amount }, newValues: { status: 'REFUNDED', subscription_status: status } });
    notify(p.user_id, { type: 'PAYMENT_REFUNDED', title: 'Payment refunded', message: `Payment ${p.reference} of ${fmtMoney(p.amount)} was refunded. Reason: ${reason}` });
    return db.prepare('SELECT * FROM payments WHERE id = ?').get(paymentId);
  })();
}

function listPayments({ q, method, status, month, from, to, studentId, page = 1, pageSize = 50, sort = 'recent' }) {
  const where = [];
  const params = {};
  if (q) { where.push('(st.full_name LIKE @q OR st.student_number LIKE @q OR pay.reference LIKE @q OR st.phone LIKE @q)'); params.q = `%${q}%`; }
  if (method) { where.push('pay.method = @method'); params.method = method; }
  if (status) { where.push('pay.status = @status'); params.status = status; }
  if (month) { where.push('p.month = @month'); params.month = month; }
  if (from) { where.push('pay.paid_on >= @from'); params.from = from; }
  if (to) { where.push('pay.paid_on <= @to'); params.to = to; }
  if (studentId) { where.push('pay.student_id = @studentId'); params.studentId = studentId; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order = { recent: 'pay.paid_on DESC, pay.id DESC', amount: 'pay.amount DESC', name: 'st.full_name ASC' }[sort] || 'pay.paid_on DESC, pay.id DESC';
  const base = `FROM payments pay JOIN students st ON st.id = pay.student_id
    JOIN subscriptions sub ON sub.id = pay.subscription_id JOIN payment_plans p ON p.id = sub.payment_plan_id
    JOIN users u ON u.id = pay.recorded_by ${w}`;
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) c ${base}`).get(params).c;
  const sum = db.prepare(`SELECT COALESCE(SUM(CASE WHEN pay.status='COMPLETED' THEN pay.amount END),0) s ${base}`).get(params).s;
  const rows = db.prepare(`SELECT pay.*, st.full_name, st.student_number, p.month, u.full_name AS recorded_by_name,
      sub.amount_due, sub.amount_paid AS month_paid, (sub.amount_due - sub.amount_paid) AS month_balance, sub.status AS subscription_status
    ${base} ORDER BY ${order} LIMIT @limit OFFSET @offset`).all({ ...params, limit: pageSize, offset: (page - 1) * pageSize });
  return { rows, total, page, pageSize, total_amount: sum };
}

module.exports = {
  computeStatus, recalc, refreshStatuses, listMealPlans, updateMealPlan, createMealPlan,
  listPlans, planByMonth, ensureSubscription, createPlan, updatePlan,
  listSubscriptions, adjustSubscription, recordPayment, refundPayment, listPayments, today,
};
