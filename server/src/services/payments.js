'use strict';
const { getDb } = require('../db');
const settings = require('./settings');
const audit = require('./audit');
const qr = require('./qr');
const { notify, moneyFormatter } = require('./notifications');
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

async function today(now) {
  return localParts(now, await settings.get('timezone')).date;
}

/** Recompute and store one subscription's status. Locks the row so concurrent changes serialise. */
async function recalc(subId, now) {
  const db = getDb();
  const row = await db.get(`SELECT sub.*, p.due_date, p.grace_days FROM subscriptions sub
    JOIN payment_plans p ON p.id = sub.payment_plan_id WHERE sub.id = ? FOR UPDATE OF sub`, [subId]);
  const status = computeStatus(row, await today(now));
  if (status !== row.status) {
    await db.run('UPDATE subscriptions SET status = ?, updated_at = ? WHERE id = ?', [status, now.toISOString(), subId]);
  }
  return status;
}

/** Bring every stored status up to date (e.g. UNPAID -> OVERDUE when grace ends). */
async function refreshStatuses(now) {
  const db = getDb();
  const t = await today(now);
  // Ordered by id so concurrent refreshes always lock rows in the same order (no deadlocks).
  const rows = await db.all(`SELECT sub.id, sub.status, sub.amount_due, sub.amount_paid, sub.amount_refunded, p.due_date, p.grace_days
    FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id ORDER BY sub.id`);
  let changed = 0;
  await db.transaction(async () => {
    for (const r of rows) {
      const s = computeStatus(r, t);
      if (s === r.status) continue;
      // Only overwrite if the row is still exactly what we read: a payment that committed in
      // the meantime must not be clobbered by a status computed from older numbers.
      const res = await db.run(`UPDATE subscriptions SET status = ?, updated_at = ?
        WHERE id = ? AND status = ? AND amount_due = ? AND amount_paid = ? AND amount_refunded = ?`,
      [s, now.toISOString(), r.id, r.status, r.amount_due, r.amount_paid, r.amount_refunded]);
      changed += res.rowCount;
    }
  });
  return changed;
}

// ---------------- Meal plan types ----------------
function listMealPlans() {
  return getDb().all(`SELECT mp.*, (SELECT COUNT(*) FROM students s WHERE s.meal_plan_id = mp.id AND s.status IN ('APPROVED','ACTIVE')) AS student_count
    FROM meal_plans mp ORDER BY mp.monthly_fee DESC, mp.id`);
}

async function updateMealPlan(id, data, actor, reason, ip) {
  const db = getDb();
  const before = await db.get('SELECT * FROM meal_plans WHERE id = ?', [id]);
  if (!before) throw notFound('Meal plan not found.');
  const next = { ...before, ...data };
  if (!next.includes_lunch && !next.includes_dinner) throw badRequest('A plan must include lunch, dinner, or both.');
  await db.transaction(async () => {
    await db.run('UPDATE meal_plans SET name = ?, monthly_fee = ?, includes_lunch = ?, includes_dinner = ?, is_active = ?, updated_at = iso_now() WHERE id = ?',
      [next.name, next.monthly_fee, Boolean(next.includes_lunch), Boolean(next.includes_dinner), Boolean(next.is_active), id]);
    await audit.log({ actor, ip, action: 'MEAL_PLAN_UPDATED', entityType: 'meal_plan', entityId: id, reason,
      oldValues: { name: before.name, monthly_fee: before.monthly_fee, includes_lunch: before.includes_lunch, includes_dinner: before.includes_dinner, is_active: before.is_active },
      newValues: { name: next.name, monthly_fee: next.monthly_fee, includes_lunch: next.includes_lunch ? 1 : 0, includes_dinner: next.includes_dinner ? 1 : 0, is_active: next.is_active ? 1 : 0 } });
  });
  return db.get('SELECT * FROM meal_plans WHERE id = ?', [id]);
}

async function createMealPlan(data, actor, ip) {
  const db = getDb();
  if (!data.includes_lunch && !data.includes_dinner) throw badRequest('A plan must include lunch, dinner, or both.');
  if (await db.get('SELECT 1 AS x FROM meal_plans WHERE code = ?', [data.code])) throw conflict(`A plan with code ${data.code} already exists.`);
  return db.transaction(async () => {
    const info = await db.get('INSERT INTO meal_plans (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES (?, ?, ?, ?, ?) RETURNING id',
      [data.code, data.name, Boolean(data.includes_lunch), Boolean(data.includes_dinner), data.monthly_fee]);
    await audit.log({ actor, ip, action: 'MEAL_PLAN_CREATED', entityType: 'meal_plan', entityId: info.id, newValues: data });
    return db.get('SELECT * FROM meal_plans WHERE id = ?', [info.id]);
  });
}

// ---------------- Billing months ("payment plans") ----------------
function listPlans() {
  return getDb().all(`
    SELECT p.*, COUNT(sub.id) AS students,
      COALESCE(SUM(sub.amount_due),0) AS total_due, COALESCE(SUM(sub.amount_paid),0) AS total_paid,
      SUM((sub.status = 'PAID')::int) AS paid_count, SUM((sub.status = 'PARTIALLY_PAID')::int) AS partial_count,
      SUM((sub.status = 'UNPAID')::int) AS unpaid_count, SUM((sub.status = 'OVERDUE')::int) AS overdue_count
    FROM payment_plans p LEFT JOIN subscriptions sub ON sub.payment_plan_id = p.id
    GROUP BY p.id ORDER BY p.month DESC`);
}

function planByMonth(month) {
  return getDb().get('SELECT * FROM payment_plans WHERE month = ?', [month]);
}

/** Create the student's bill for a month if they don't have one. Resolves to the subscription. */
async function ensureSubscription(studentId, plan, now) {
  const db = getDb();
  const existing = await db.get('SELECT * FROM subscriptions WHERE student_id = ? AND payment_plan_id = ?', [studentId, plan.id]);
  if (existing) return existing;
  const st = await db.get('SELECT s.meal_plan_id, mp.monthly_fee FROM students s JOIN meal_plans mp ON mp.id = s.meal_plan_id WHERE s.id = ?', [studentId]);
  const status = computeStatus({ amount_due: st.monthly_fee, amount_paid: 0, amount_refunded: 0, due_date: plan.due_date, grace_days: plan.grace_days }, await today(now));
  // ON CONFLICT: two requests billing the same student at once must not fail or double-bill.
  const inserted = await db.get(`INSERT INTO subscriptions (student_id, payment_plan_id, meal_plan_id, amount_due, status) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (student_id, payment_plan_id) DO NOTHING RETURNING *`, [studentId, plan.id, st.meal_plan_id, st.monthly_fee, status]);
  return inserted || db.get('SELECT * FROM subscriptions WHERE student_id = ? AND payment_plan_id = ?', [studentId, plan.id]);
}

async function createPlan({ month, title, due_date, grace_days }, actor, ip, now) {
  const db = getDb();
  if (await planByMonth(month)) throw conflict(`A payment plan for ${monthLabel(month)} already exists.`);
  if (due_date.slice(0, 7) !== month) throw badRequest('Due date must fall inside the plan month.');
  return db.transaction(async () => {
    const plan = await db.get('INSERT INTO payment_plans (month, title, due_date, grace_days, created_by) VALUES (?, ?, ?, ?, ?) RETURNING *',
      [month, title || monthLabel(month), due_date, grace_days, actor.id]);
    const students = await db.all("SELECT id FROM students WHERE status IN ('APPROVED','ACTIVE') ORDER BY id");
    for (const s of students) await ensureSubscription(s.id, plan, now);
    await audit.log({ actor, ip, action: 'PAYMENT_PLAN_CREATED', entityType: 'payment_plan', entityId: plan.id,
      newValues: { month, title: plan.title, due_date, grace_days, students_billed: students.length } });
    return { ...plan, students_billed: students.length };
  });
}

async function updatePlan(id, data, actor, reason, ip, now) {
  const db = getDb();
  const before = await db.get('SELECT * FROM payment_plans WHERE id = ?', [id]);
  if (!before) throw notFound('Payment plan not found.');
  const next = { ...before, ...data };
  if (next.due_date.slice(0, 7) !== before.month) throw badRequest('Due date must fall inside the plan month.');
  await db.transaction(async () => {
    await db.run('UPDATE payment_plans SET title = ?, due_date = ?, grace_days = ?, is_active = ? WHERE id = ?',
      [next.title, next.due_date, next.grace_days, Boolean(next.is_active), id]);
    await audit.log({ actor, ip, action: 'PAYMENT_PLAN_UPDATED', entityType: 'payment_plan', entityId: id, reason,
      oldValues: { title: before.title, due_date: before.due_date, grace_days: before.grace_days, is_active: before.is_active },
      newValues: { title: next.title, due_date: next.due_date, grace_days: next.grace_days, is_active: next.is_active ? 1 : 0 } });
  });
  await refreshStatuses(now);
  return db.get('SELECT * FROM payment_plans WHERE id = ?', [id]);
}

// ---------------- Subscriptions (per-student balances) ----------------
async function listSubscriptions({ month, status, q, faculty, page = 1, pageSize = 50, sort = 'name' }) {
  const where = [];
  const params = {};
  if (month) { where.push('p.month = @month'); params.month = month; }
  if (status) { where.push('sub.status = @status'); params.status = status; }
  if (faculty) { where.push('st.faculty = @faculty'); params.faculty = faculty; }
  if (q) { where.push('(st.full_name ILIKE @q OR st.student_number ILIKE @q OR st.phone ILIKE @q)'); params.q = `%${q}%`; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order = { name: 'st.full_name ASC', balance: '(sub.amount_due - sub.amount_paid) DESC', status: 'sub.status ASC, st.full_name ASC', month: 'p.month DESC, st.full_name' }[sort] || 'st.full_name ASC';
  const db = getDb();
  const base = `FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id
    JOIN students st ON st.id = sub.student_id JOIN meal_plans mp ON mp.id = sub.meal_plan_id ${w}`;
  const total = (await db.get(`SELECT COUNT(*) c ${base}`, params)).c;
  const totals = await db.get(`SELECT COALESCE(SUM(sub.amount_due),0) due, COALESCE(SUM(sub.amount_paid),0) paid ${base}`, params);
  const rows = await db.all(`SELECT sub.*, p.month, p.title AS plan_title, p.due_date, p.grace_days,
      st.full_name, st.student_number, st.faculty, st.phone, mp.name AS meal_plan_name,
      (sub.amount_due - sub.amount_paid) AS balance,
      CASE WHEN sub.amount_due = 0 THEN 100 ELSE ROUND(sub.amount_paid * 100.0 / sub.amount_due, 1) END AS percent_paid
    ${base} ORDER BY ${order}, sub.id LIMIT @limit OFFSET @offset`, { ...params, limit: pageSize, offset: (page - 1) * pageSize });
  return { rows, total, page, pageSize, totals: { ...totals, balance: totals.due - totals.paid } };
}

async function adjustSubscription(subId, amountDue, actor, reason, ip, now) {
  const db = getDb();
  const money = await moneyFormatter();
  await db.transaction(async () => {
    const sub = await db.get(`SELECT sub.*, st.full_name, p.month FROM subscriptions sub JOIN students st ON st.id = sub.student_id
      JOIN payment_plans p ON p.id = sub.payment_plan_id WHERE sub.id = ? FOR UPDATE OF sub`, [subId]);
    if (!sub) throw notFound('Billing record not found.');
    if (amountDue < sub.amount_paid) {
      throw badRequest(`Amount due cannot be less than what has already been paid (${money(sub.amount_paid)}). Refund a payment first.`);
    }
    await db.run('UPDATE subscriptions SET amount_due = ?, updated_at = ? WHERE id = ?', [amountDue, now.toISOString(), subId]);
    await recalc(subId, now);
    await audit.log({ actor, ip, action: 'AMOUNT_DUE_CHANGED', entityType: 'subscription', entityId: subId, reason,
      oldValues: { student: sub.full_name, month: sub.month, amount_due: sub.amount_due },
      newValues: { student: sub.full_name, month: sub.month, amount_due: amountDue } });
  });
  return db.get('SELECT * FROM subscriptions WHERE id = ?', [subId]);
}

// ---------------- Payments ----------------
async function recordPayment(input, actor, ip, now, idempotencyKey) {
  const db = getDb();
  if (idempotencyKey) {
    const existing = await db.get('SELECT * FROM payments WHERE idempotency_key = ?', [idempotencyKey]);
    if (existing) return { payment: existing, replayed: true };
  }
  const student = await db.get('SELECT * FROM students WHERE id = ?', [input.student_id]);
  if (!student) throw notFound('Student not found.');
  if (!['APPROVED', 'ACTIVE'].includes(student.status)) {
    throw badRequest(`Payments can only be recorded for approved or active students. This student is ${student.status.toLowerCase()}.`);
  }
  const plan = await planByMonth(input.month);
  if (!plan) throw badRequest(`There is no payment plan for ${monthLabel(input.month)}. Create it under Payments > Monthly plans first.`);
  if (input.paid_on > await today(now)) throw badRequest('Payment date cannot be in the future.');

  const reference = input.reference ? input.reference.trim() : `RCPT-${input.month.replace('-', '')}-${randomCode(6)}`;
  const duplicateReference = () => conflict(`A payment with reference ${reference} has already been recorded. Check the payment history before recording it again.`);
  if (await db.get('SELECT 1 AS x FROM payments WHERE lower(reference) = lower(?)', [reference])) throw duplicateReference();
  const money = await moneyFormatter();

  try {
    return await db.transaction(async () => {
      let sub = await ensureSubscription(student.id, plan, now);
      // Lock the bill: two payments for the same month must see each other's effect.
      sub = await db.get('SELECT * FROM subscriptions WHERE id = ? FOR UPDATE', [sub.id]);
      const balance = sub.amount_due - sub.amount_paid;
      if (balance <= 0) throw conflict(`${student.full_name} has already paid in full for ${monthLabel(plan.month)}.`);
      if (input.amount > balance) {
        throw badRequest(`Amount exceeds the remaining balance of ${money(balance)} for ${monthLabel(plan.month)}.`);
      }
      const payment = await db.get(`INSERT INTO payments (subscription_id, student_id, amount, method, reference, paid_on, notes, recorded_by, idempotency_key)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`, [sub.id, student.id, input.amount, input.method, reference, input.paid_on, input.notes || null, actor.id, idempotencyKey || null]);
      await db.run('UPDATE subscriptions SET amount_paid = amount_paid + ?, updated_at = ? WHERE id = ?', [input.amount, now.toISOString(), sub.id]);
      const status = await recalc(sub.id, now);

      // First qualifying payment activates an approved account and issues the QR code.
      const qualifies = status === 'PAID' || (status === 'PARTIALLY_PAID' && await settings.get('allow_partial_payment_meals'));
      const current = await db.get('SELECT status FROM students WHERE id = ? FOR UPDATE', [student.id]);
      let activated = false;
      if (current.status === 'APPROVED' && qualifies) {
        await db.run("UPDATE students SET status = 'ACTIVE', updated_at = ? WHERE id = ?", [now.toISOString(), student.id]);
        await audit.log({ actor, ip, action: 'STUDENT_ACTIVATED', entityType: 'student', entityId: student.id, reason: 'Payment received', oldValues: { status: 'APPROVED' }, newValues: { status: 'ACTIVE' } });
        activated = true;
      }
      if (activated || current.status === 'ACTIVE') await qr.ensure(student.id, actor, now);

      const remaining = balance - input.amount;
      await audit.log({ actor, ip, action: 'PAYMENT_RECORDED', entityType: 'payment', entityId: payment.id,
        newValues: { student: student.full_name, month: plan.month, amount: input.amount, method: input.method, reference, status, remaining } });
      await notify(student.user_id, {
        type: 'PAYMENT_RECORDED', title: 'Payment successfully recorded',
        message: `We received ${money(input.amount)} for ${monthLabel(plan.month)} (ref ${reference}). ${remaining > 0 ? `Remaining balance: ${money(remaining)}.` : 'Your month is fully paid.'}${activated ? ' Your account is now active and your meal QR code is ready.' : ''}`,
        channels: ['IN_APP', 'SMS'],
      });
      return { payment: { ...payment, subscription_status: status, remaining_balance: remaining, account_activated: activated }, replayed: false };
    });
  } catch (error) {
    // Lost a race against an identical request: report what the winner recorded.
    if (error && error.code === '23505') {
      if (idempotencyKey && error.constraint === 'uq_payments_idempotency') {
        const existing = await db.get('SELECT * FROM payments WHERE idempotency_key = ?', [idempotencyKey]);
        if (existing) return { payment: existing, replayed: true };
      }
      if (error.constraint === 'uq_payments_reference_ci') throw duplicateReference();
    }
    throw error;
  }
}

async function refundPayment(paymentId, reason, actor, ip, now) {
  const db = getDb();
  const p = await db.get('SELECT pay.*, st.full_name, st.user_id FROM payments pay JOIN students st ON st.id = pay.student_id WHERE pay.id = ?', [paymentId]);
  if (!p) throw notFound('Payment not found.');
  if (p.status === 'REFUNDED') throw conflict('This payment has already been refunded.');
  const money = await moneyFormatter();
  return db.transaction(async () => {
    // The status guard makes a double refund impossible even when two requests race.
    const claimed = await db.run("UPDATE payments SET status = 'REFUNDED', refunded_by = ?, refunded_at = ?, refund_reason = ? WHERE id = ? AND status <> 'REFUNDED'",
      [actor.id, now.toISOString(), reason, paymentId]);
    if (!claimed.rowCount) throw conflict('This payment has already been refunded.');
    await db.run('UPDATE subscriptions SET amount_paid = amount_paid - ?, amount_refunded = amount_refunded + ?, updated_at = ? WHERE id = ?',
      [p.amount, p.amount, now.toISOString(), p.subscription_id]);
    const status = await recalc(p.subscription_id, now);
    await audit.log({ actor, ip, action: 'PAYMENT_REFUNDED', entityType: 'payment', entityId: paymentId, reason,
      oldValues: { status: 'COMPLETED', amount: p.amount }, newValues: { status: 'REFUNDED', subscription_status: status } });
    await notify(p.user_id, { type: 'PAYMENT_REFUNDED', title: 'Payment refunded', message: `Payment ${p.reference} of ${money(p.amount)} was refunded. Reason: ${reason}` });
    return db.get('SELECT * FROM payments WHERE id = ?', [paymentId]);
  });
}

async function listPayments({ q, method, status, month, from, to, studentId, page = 1, pageSize = 50, sort = 'recent' }) {
  const where = [];
  const params = {};
  if (q) { where.push('(st.full_name ILIKE @q OR st.student_number ILIKE @q OR pay.reference ILIKE @q OR st.phone ILIKE @q)'); params.q = `%${q}%`; }
  if (method) { where.push('pay.method = @method'); params.method = method; }
  if (status) { where.push('pay.status = @status'); params.status = status; }
  if (month) { where.push('p.month = @month'); params.month = month; }
  if (from) { where.push('pay.paid_on >= @from'); params.from = from; }
  if (to) { where.push('pay.paid_on <= @to'); params.to = to; }
  if (studentId) { where.push('pay.student_id = @studentId'); params.studentId = studentId; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order = { recent: 'pay.paid_on DESC, pay.id DESC', amount: 'pay.amount DESC, pay.id DESC', name: 'st.full_name ASC, pay.id DESC' }[sort] || 'pay.paid_on DESC, pay.id DESC';
  const base = `FROM payments pay JOIN students st ON st.id = pay.student_id
    JOIN subscriptions sub ON sub.id = pay.subscription_id JOIN payment_plans p ON p.id = sub.payment_plan_id
    JOIN users u ON u.id = pay.recorded_by ${w}`;
  const db = getDb();
  const total = (await db.get(`SELECT COUNT(*) c ${base}`, params)).c;
  const sum = (await db.get(`SELECT COALESCE(SUM(CASE WHEN pay.status='COMPLETED' THEN pay.amount END),0) s ${base}`, params)).s;
  const rows = await db.all(`SELECT pay.*, st.full_name, st.student_number, p.month, u.full_name AS recorded_by_name,
      sub.amount_due, sub.amount_paid AS month_paid, (sub.amount_due - sub.amount_paid) AS month_balance, sub.status AS subscription_status
    ${base} ORDER BY ${order} LIMIT @limit OFFSET @offset`, { ...params, limit: pageSize, offset: (page - 1) * pageSize });
  return { rows, total, page, pageSize, total_amount: sum };
}

module.exports = {
  computeStatus, recalc, refreshStatuses, listMealPlans, updateMealPlan, createMealPlan,
  listPlans, planByMonth, ensureSubscription, createPlan, updatePlan,
  listSubscriptions, adjustSubscription, recordPayment, refundPayment, listPayments, today,
};
