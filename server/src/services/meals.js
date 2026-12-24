'use strict';
const { getDb } = require('../db');
const settings = require('./settings');
const audit = require('./audit');
const qr = require('./qr');
const payments = require('./payments');
const { notify, moneyFormatter } = require('./notifications');
const { localParts, toMinutes, monthLabel } = require('../utils/time');

const MEALS = ['LUNCH', 'DINNER'];
const MEAL_NAME = { LUNCH: 'lunch', DINNER: 'dinner' };

/** Which meal (if any) is being served at this moment, plus the full schedule. */
async function currentMeal(now, loadedSettings) {
  const s = loadedSettings || await settings.getAll();
  const local = localParts(now, s.timezone);
  let active = null;
  for (const m of MEALS) {
    const w = s.meal_windows[m];
    if (w.enabled && local.minutes >= toMinutes(w.start) && local.minutes < toMinutes(w.end)) active = m;
  }
  return { meal: active, local, windows: s.meal_windows, timezone: s.timezone };
}

function windowText(windows) {
  return MEALS.filter((m) => windows[m].enabled).map((m) => `${m === 'LUNCH' ? 'Lunch' : 'Dinner'} ${windows[m].start}–${windows[m].end}`).join(', ');
}

function fmtTime(iso, tz) {
  return new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz });
}

/**
 * Verify a scanned QR code and, if everything checks out, record the meal.
 * Every attempt (approved or rejected) is written to scan_attempts and the audit log.
 * All decisions happen here on the server; the scanner page only displays the verdict.
 */
async function scan({ payload, mealType, location }, staff, { now, ip }) {
  const db = getDb();
  const s = await settings.getAll();
  const money = await moneyFormatter();
  const { meal: activeMeal, local, windows } = await currentMeal(now, s);
  const date = local.date;
  const loc = location || staff.staff_location || s.scanner_locations[0];

  const out = {
    approved: false, result: null, title: '', message: '', student: null, meal_type: mealType || activeMeal,
    meal_date: date, scanned_at: now.toISOString(), payment: null,
  };

  const finish = async (result, title, message, extra = {}) => {
    Object.assign(out, { result, title, message }, extra);
    const attempt = await db.get(`INSERT INTO scan_attempts (student_id, qr_token_id, token_hint, meal_type, meal_date, result, message, staff_user_id, location, meal_record_id, scanned_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`, [
      out.student ? out.student.id : null, extra.tokenId || null, extra.tokenHint || null, out.meal_type || null, date,
      result, message, staff.id, loc, out.meal_record_id || null, now.toISOString()]);
    out.attempt_id = attempt.id;
    await audit.log({ actor: staff, ip, action: 'MEAL_SCAN', entityType: 'student', entityId: out.student ? out.student.id : null,
      newValues: { result, meal: out.meal_type, date, location: loc } });
    delete out.tokenId; delete out.tokenHint;
    return out;
  };

  return db.transaction(async () => {
    // 1. Is this a genuine code that belongs to a registered student?
    const { token, reason } = await qr.resolve(payload, now);
    if (!token || reason === 'UNKNOWN' || reason === 'MALFORMED') {
      return finish('INVALID_QR', 'Invalid QR code', 'This code is not a campus meal pass. Ask the student to open their QR code in the student portal.');
    }
    const student = await db.get(`SELECT s.id, s.student_number, s.full_name, s.faculty, s.program, s.year_of_study, s.status, s.photo_data, s.user_id,
        mp.name AS meal_plan_name, mp.includes_lunch, mp.includes_dinner
      FROM students s JOIN meal_plans mp ON mp.id = s.meal_plan_id WHERE s.id = ?`, [token.student_id]);
    if (!student) return finish('INVALID_QR', 'Invalid QR code', 'No student is linked to this code.', { tokenId: token.id, tokenHint: token.token_hint });
    out.student = {
      id: student.id, full_name: student.full_name, student_number: student.student_number, faculty: student.faculty,
      program: student.program, year_of_study: student.year_of_study, photo_data: student.photo_data, meal_plan: student.meal_plan_name, status: student.status,
    };
    const tk = { tokenId: token.id, tokenHint: token.token_hint };
    if (reason === 'REVOKED') return finish('INVALID_QR', 'QR code replaced', 'This QR code is no longer valid because a newer one was issued. Ask the student to show their current code.', tk);
    if (reason === 'EXPIRED') return finish('QR_EXPIRED', 'QR code expired', 'This QR code has expired. The student should ask the dining office for a new one.', tk);

    // 2. Is the account active?
    if (student.status !== 'ACTIVE') {
      const why = { PENDING: 'is still waiting for approval', APPROVED: 'is approved but not yet activated by a payment', INACTIVE: 'is inactive', SUSPENDED: 'is suspended', REJECTED: 'was not approved' }[student.status];
      return finish('ACCOUNT_INACTIVE', 'Account not active', `${student.full_name}'s meal account ${why}.`, tk);
    }

    // 3–4. Has the student paid for this month, and is the account overdue?
    const plan = await payments.planByMonth(local.month);
    const sub = plan && await db.get('SELECT * FROM subscriptions WHERE student_id = ? AND payment_plan_id = ?', [student.id, plan.id]);
    if (sub) {
      // recalc locks the bill row, so concurrent scans of one student are processed one at a time.
      const status = await payments.recalc(sub.id, now);
      out.payment = { month: local.month, status, amount_due: sub.amount_due, amount_paid: sub.amount_paid, balance: sub.amount_due - sub.amount_paid };
    }
    if (!plan || !plan.is_active) {
      return finish('PAYMENT_NOT_VALID', 'Payment not valid', `No payment plan is open for ${monthLabel(local.month)}. Contact the dining office.`, tk);
    }
    if (!sub) return finish('PAYMENT_NOT_VALID', 'Payment not valid', `${student.full_name} has no bill for ${monthLabel(local.month)}.`, tk);
    const pst = out.payment.status;
    if (pst === 'OVERDUE') {
      return finish('PAYMENT_OVERDUE', 'Payment overdue', `${student.full_name}'s ${monthLabel(local.month)} payment is overdue. Balance: ${money(out.payment.balance)}.`, tk);
    }
    const partialOk = pst === 'PARTIALLY_PAID' && s.allow_partial_payment_meals;
    if (pst !== 'PAID' && !partialOk) {
      const detail = pst === 'PARTIALLY_PAID' ? `only partly paid (balance ${money(out.payment.balance)})` : pst === 'REFUNDED' ? 'refunded' : 'not paid';
      return finish('PAYMENT_NOT_VALID', 'Payment not valid', `${student.full_name}'s ${monthLabel(local.month)} meal payment is ${detail}.`, tk);
    }

    // 5–6. Is a meal being served now, and which one?
    if (mealType && !MEALS.includes(mealType)) return finish('MEAL_NOT_AVAILABLE', 'Meal not available', 'Unknown meal type.', tk);
    const meal = mealType || activeMeal;
    out.meal_type = meal;
    if (!meal) {
      return finish('OUTSIDE_MEAL_TIME', 'Outside meal time', `No meal is being served right now (${local.time}). Serving times: ${windowText(windows)}.`, tk);
    }
    if (!windows[meal].enabled) return finish('MEAL_NOT_AVAILABLE', 'Meal not available', `${meal === 'LUNCH' ? 'Lunch' : 'Dinner'} service is currently switched off.`, tk);
    if (meal !== activeMeal) {
      return finish('OUTSIDE_MEAL_TIME', 'Outside meal time', `It is ${local.time}. ${meal === 'LUNCH' ? 'Lunch' : 'Dinner'} is served ${windows[meal].start}–${windows[meal].end}.`, tk);
    }
    const inPlan = meal === 'LUNCH' ? student.includes_lunch : student.includes_dinner;
    if (!inPlan) return finish('NOT_IN_PLAN', 'Not in meal plan', `${student.full_name}'s plan (${student.meal_plan_name}) does not include ${MEAL_NAME[meal]}.`, tk);

    // 7. Already served? (checked here for a friendly message; the UNIQUE index enforces it regardless)
    const prior = await db.get('SELECT * FROM meal_records WHERE student_id = ? AND meal_date = ? AND meal_type = ?', [student.id, date, meal]);
    if (prior) {
      return finish('ALREADY_SERVED', 'Already served', `${student.full_name} has already received ${MEAL_NAME[meal]} today (at ${fmtTime(prior.served_at, s.timezone)}).`,
        { ...tk, served_at: prior.served_at });
    }

    let info;
    try {
      // Nested transaction = SAVEPOINT: PostgreSQL aborts the whole transaction on a constraint
      // error, so the insert is isolated to let us still record this attempt afterwards.
      info = await db.transaction(() => db.get(`INSERT INTO meal_records (student_id, meal_date, meal_type, served_at, staff_user_id, qr_token_id, location)
        VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`, [student.id, date, meal, now.toISOString(), staff.id, token.id, loc]));
    } catch (e) {
      // Two scanners hit the same code at the same instant: the database constraint wins.
      if (e && e.code === '23505') {
        return finish('ALREADY_SERVED', 'Already served', `${student.full_name} has already received ${MEAL_NAME[meal]} today.`, tk);
      }
      throw e;
    }
    out.meal_record_id = info.id;
    await db.run(`INSERT INTO attendance (student_id, attend_date, first_seen_at, last_seen_at, lunch_served, dinner_served)
      VALUES (@sid, @d, @t, @t, @l, @dn)
      ON CONFLICT (student_id, attend_date) DO UPDATE SET last_seen_at = EXCLUDED.last_seen_at,
        lunch_served = attendance.lunch_served OR EXCLUDED.lunch_served,
        dinner_served = attendance.dinner_served OR EXCLUDED.dinner_served`,
    { sid: student.id, d: date, t: now.toISOString(), l: meal === 'LUNCH', dn: meal === 'DINNER' });
    if (s.meal_confirmation_notifications) {
      await notify(student.user_id, { type: 'MEAL_RECORDED', title: `${meal === 'LUNCH' ? 'Lunch' : 'Dinner'} recorded`,
        message: `Your ${MEAL_NAME[meal]} on ${date} was recorded at ${fmtTime(now.toISOString(), s.timezone)} (${loc}).` });
    }
    return finish('APPROVED', 'Meal approved', `${meal === 'LUNCH' ? 'Lunch' : 'Dinner'} served to ${student.full_name}.`, { ...tk, approved: true, served_at: now.toISOString() });
  });
}

async function listMeals({ q, mealType, from, to, date, studentId, staffId, page = 1, pageSize = 50, sort = 'recent' }) {
  const where = [];
  const params = {};
  if (q) { where.push('(s.full_name ILIKE @q OR s.student_number ILIKE @q)'); params.q = `%${q}%`; }
  if (mealType) { where.push('m.meal_type = @mealType'); params.mealType = mealType; }
  if (date) { where.push('m.meal_date = @date'); params.date = date; }
  if (from) { where.push('m.meal_date >= @from'); params.from = from; }
  if (to) { where.push('m.meal_date <= @to'); params.to = to; }
  if (studentId) { where.push('m.student_id = @studentId'); params.studentId = studentId; }
  if (staffId) { where.push('m.staff_user_id = @staffId'); params.staffId = staffId; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order = { recent: 'm.served_at DESC', name: 's.full_name ASC, m.served_at DESC', oldest: 'm.served_at ASC' }[sort] || 'm.served_at DESC';
  const base = `FROM meal_records m JOIN students s ON s.id = m.student_id JOIN users u ON u.id = m.staff_user_id ${w}`;
  const db = getDb();
  const total = (await db.get(`SELECT COUNT(*) c ${base}`, params)).c;
  const counts = await db.get(`SELECT SUM((m.meal_type='LUNCH')::int) lunch, SUM((m.meal_type='DINNER')::int) dinner ${base}`, params);
  const rows = await db.all(`SELECT m.*, s.full_name, s.student_number, s.faculty, u.full_name AS staff_name ${base}
    ORDER BY ${order}, m.id LIMIT @limit OFFSET @offset`, { ...params, limit: pageSize, offset: (page - 1) * pageSize });
  return { rows, total, page, pageSize, counts: { lunch: counts.lunch || 0, dinner: counts.dinner || 0 } };
}

async function listScans({ date, result, staffId, page = 1, pageSize = 50 }) {
  const where = [];
  const params = {};
  if (date) { where.push('a.meal_date = @date'); params.date = date; }
  if (result) { where.push('a.result = @result'); params.result = result; }
  if (staffId) { where.push('a.staff_user_id = @staffId'); params.staffId = staffId; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = (await db.get(`SELECT COUNT(*) c FROM scan_attempts a ${w}`, params)).c;
  const rows = await db.all(`SELECT a.*, s.full_name, s.student_number, u.full_name AS staff_name FROM scan_attempts a
    LEFT JOIN students s ON s.id = a.student_id JOIN users u ON u.id = a.staff_user_id ${w}
    ORDER BY a.scanned_at DESC, a.id DESC LIMIT @limit OFFSET @offset`, { ...params, limit: pageSize, offset: (page - 1) * pageSize });
  return { rows, total, page, pageSize };
}

module.exports = { scan, currentMeal, listMeals, listScans, MEALS };
