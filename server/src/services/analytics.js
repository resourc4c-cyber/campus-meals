'use strict';
const { getDb } = require('../db');
const settings = require('./settings');
const payments = require('./payments');
const { localParts, addDays, monthRange, monthLabel, daysBetween } = require('../utils/time');

async function ctx(now) {
  const s = await settings.getAll();
  const local = localParts(now, s.timezone);
  return { tz: s.timezone, today: local.date, month: local.month, currency: s.currency };
}

async function dashboard(now) {
  await payments.refreshStatuses(now);
  const db = getDb();
  const { today, month, currency } = await ctx(now);
  const weekStart = addDays(today, -6);
  const { start: monthStart } = monthRange(month);
  const plan = await payments.planByMonth(month);
  const planId = plan ? plan.id : -1;
  const days = [];
  for (let i = 13; i >= 0; i -= 1) days.push(addDays(today, -i));

  const [st, pay, allTimeRow, outstandingRow, mealsToday, weekRow, monthRow, presentRow, notCollected, eligibleRow,
    mealRows, attRows, revRows, faculties, recentScans] = await Promise.all([
    db.get(`SELECT COUNT(*) FILTER (WHERE status != 'REJECTED') total,
      COUNT(*) FILTER (WHERE status = 'ACTIVE') active,
      COUNT(*) FILTER (WHERE status IN ('INACTIVE','SUSPENDED')) inactive,
      COUNT(*) FILTER (WHERE status = 'PENDING') pending,
      COUNT(*) FILTER (WHERE status = 'APPROVED') awaiting_payment,
      COUNT(*) FILTER (WHERE registration_date >= ?) new_30d
    FROM students`, [addDays(today, -29)]),
    db.get(`SELECT COUNT(*) billed,
      COUNT(*) FILTER (WHERE sub.status='PAID') paid, COUNT(*) FILTER (WHERE sub.status='PARTIALLY_PAID') partial,
      COUNT(*) FILTER (WHERE sub.status='UNPAID') unpaid, COUNT(*) FILTER (WHERE sub.status='OVERDUE') overdue,
      COUNT(*) FILTER (WHERE sub.status='REFUNDED') refunded,
      COALESCE(SUM(sub.amount_due),0) due, COALESCE(SUM(sub.amount_paid),0) collected
    FROM subscriptions sub JOIN students s ON s.id = sub.student_id
    WHERE sub.payment_plan_id = ? AND s.status IN ('APPROVED','ACTIVE')`, [planId]),
    db.get("SELECT COALESCE(SUM(amount),0) s FROM payments WHERE status='COMPLETED'"),
    db.get(`SELECT COALESCE(SUM(sub.amount_due - sub.amount_paid),0) s FROM subscriptions sub
      JOIN students s ON s.id = sub.student_id JOIN payment_plans p ON p.id = sub.payment_plan_id
      WHERE s.status IN ('APPROVED','ACTIVE') AND p.month <= ?`, [month]),
    db.get(`SELECT COUNT(*) FILTER (WHERE meal_type='LUNCH') lunch, COUNT(*) FILTER (WHERE meal_type='DINNER') dinner
      FROM meal_records WHERE meal_date = ?`, [today]),
    db.get('SELECT COUNT(*) c FROM meal_records WHERE meal_date BETWEEN ? AND ?', [weekStart, today]),
    db.get('SELECT COUNT(*) c FROM meal_records WHERE meal_date BETWEEN ? AND ?', [monthStart, today]),
    db.get('SELECT COUNT(*) c FROM attendance a JOIN students s ON s.id=a.student_id WHERE a.attend_date = ?', [today]),
    db.all(`SELECT s.id, s.full_name, s.student_number, s.faculty, mp.name AS meal_plan_name
      FROM students s JOIN meal_plans mp ON mp.id = s.meal_plan_id
      JOIN subscriptions sub ON sub.student_id = s.id AND sub.payment_plan_id = ? AND sub.status = 'PAID'
      WHERE s.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.student_id = s.id AND a.attend_date = ?)
      ORDER BY s.full_name`, [planId, today]),
    db.get(`SELECT COUNT(*) c FROM students s JOIN subscriptions sub ON sub.student_id = s.id AND sub.payment_plan_id = ?
      WHERE s.status='ACTIVE' AND sub.status='PAID'`, [planId]),
    db.all('SELECT meal_date, meal_type, COUNT(*) c FROM meal_records WHERE meal_date BETWEEN ? AND ? GROUP BY meal_date, meal_type', [days[0], today]),
    db.all('SELECT attend_date, COUNT(*) c FROM attendance WHERE attend_date BETWEEN ? AND ? GROUP BY attend_date', [days[0], today]),
    db.all(`SELECT p.month, COALESCE(SUM(sub.amount_paid),0) collected, COALESCE(SUM(sub.amount_due),0) due
      FROM payment_plans p LEFT JOIN subscriptions sub ON sub.payment_plan_id = p.id GROUP BY p.month`),
    db.all("SELECT faculty, COUNT(*) c FROM students WHERE status = 'ACTIVE' GROUP BY faculty ORDER BY c DESC, faculty"),
    db.all(`SELECT a.id, a.result, a.meal_type, a.scanned_at, a.location, s.full_name, s.student_number, u.full_name AS staff_name
      FROM scan_attempts a LEFT JOIN students s ON s.id = a.student_id JOIN users u ON u.id = a.staff_user_id
      ORDER BY a.scanned_at DESC, a.id DESC LIMIT 8`),
  ]);
  const allTime = allTimeRow.s;
  const outstandingAll = outstandingRow.s;
  const week = weekRow.c;
  const monthMeals = monthRow.c;
  const presentToday = presentRow.c;
  const eligible = eligibleRow.c;

  const mealsByDay = days.map((d) => ({
    date: d,
    lunch: mealRows.find((r) => r.meal_date === d && r.meal_type === 'LUNCH')?.c || 0,
    dinner: mealRows.find((r) => r.meal_date === d && r.meal_type === 'DINNER')?.c || 0,
  }));
  const activeCount = st.active || 0;
  const attendanceByDay = days.map((d) => {
    const c = attRows.find((r) => r.attend_date === d)?.c || 0;
    return { date: d, present: c, percent: activeCount ? Math.round((c / activeCount) * 1000) / 10 : 0 };
  });

  const months = [];
  for (let i = 5; i >= 0; i -= 1) {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    months.push(d.toISOString().slice(0, 7));
  }
  const revenueByMonth = months.map((m) => {
    const r = revRows.find((x) => x.month === m);
    return { month: m, label: monthLabel(m), collected: r ? r.collected : 0, due: r ? r.due : 0 };
  });

  return {
    today, month, month_label: monthLabel(month), currency, has_plan: Boolean(plan),
    students: st,
    payments: { ...pay, outstanding: pay.due - pay.collected, collected_all_time: allTime, outstanding_all: outstandingAll,
      percent_collected: pay.due ? Math.round((pay.collected / pay.due) * 1000) / 10 : 0 },
    meals: { lunch_today: mealsToday.lunch, dinner_today: mealsToday.dinner, total_today: mealsToday.lunch + mealsToday.dinner, week, month: monthMeals },
    attendance: { present_today: presentToday, eligible_today: eligible, percent: eligible ? Math.round((presentToday / eligible) * 1000) / 10 : 0,
      not_collected_count: notCollected.length, not_collected: notCollected.slice(0, 12) },
    charts: { meals_by_day: mealsByDay, attendance_by_day: attendanceByDay, revenue_by_month: revenueByMonth,
      payment_status: { PAID: pay.paid, PARTIALLY_PAID: pay.partial, UNPAID: pay.unpaid, OVERDUE: pay.overdue }, faculties },
    recent_scans: recentScans,
  };
}

// ------------------------------- Attendance -------------------------------
async function attendanceForDate(date, { q, faculty, presence } = {}) {
  const db = getDb();
  const where = ["s.status = 'ACTIVE'"];
  const params = { date };
  if (q) { where.push('(s.full_name ILIKE @q OR s.student_number ILIKE @q)'); params.q = `%${q}%`; }
  if (faculty) { where.push('s.faculty = @faculty'); params.faculty = faculty; }
  if (presence === 'PRESENT') where.push('a.id IS NOT NULL');
  if (presence === 'ABSENT') where.push('a.id IS NULL');
  const rows = await db.all(`SELECT s.id, s.full_name, s.student_number, s.faculty, s.program, mp.name AS meal_plan_name,
      CASE WHEN a.id IS NULL THEN 'ABSENT' ELSE 'PRESENT' END AS presence,
      COALESCE(a.lunch_served, FALSE) lunch_served, COALESCE(a.dinner_served, FALSE) dinner_served, a.first_seen_at, a.last_seen_at
    FROM students s JOIN meal_plans mp ON mp.id = s.meal_plan_id
    LEFT JOIN attendance a ON a.student_id = s.id AND a.attend_date = @date
    WHERE ${where.join(' AND ')} ORDER BY s.full_name`, params);
  const present = rows.filter((r) => r.presence === 'PRESENT').length;
  return { date, rows, present, absent: rows.length - present, percent: rows.length ? Math.round((present / rows.length) * 1000) / 10 : 0 };
}

async function attendanceSummary(from, to, now, { q, faculty } = {}) {
  const db = getDb();
  const { today } = await ctx(now);
  const end = to > today ? today : to;
  const days = Math.max(0, daysBetween(from, end) + 1);
  const where = ["s.status IN ('ACTIVE','INACTIVE','SUSPENDED')"];
  const params = { from, to: end };
  if (q) { where.push('(s.full_name ILIKE @q OR s.student_number ILIKE @q)'); params.q = `%${q}%`; }
  if (faculty) { where.push('s.faculty = @faculty'); params.faculty = faculty; }
  const rows = (await db.all(`SELECT s.id, s.full_name, s.student_number, s.faculty, s.status,
      COUNT(a.id) AS days_present, COALESCE(SUM(a.lunch_served::int),0) lunches, COALESCE(SUM(a.dinner_served::int),0) dinners
    FROM students s LEFT JOIN attendance a ON a.student_id = s.id AND a.attend_date BETWEEN @from AND @to
    WHERE ${where.join(' AND ')} GROUP BY s.id ORDER BY s.full_name`, params))
    .map((r) => ({ ...r, days_absent: Math.max(0, days - r.days_present), percent: days ? Math.round((r.days_present / days) * 1000) / 10 : 0 }));
  const avg = rows.length ? Math.round((rows.reduce((a, r) => a + r.percent, 0) / rows.length) * 10) / 10 : 0;
  return { from, to: end, days, rows, average_percent: avg };
}

// ------------------------------- Reports -------------------------------
async function paymentReport(month, { status, faculty } = {}, now) {
  await payments.refreshStatuses(now);
  const r = await payments.listSubscriptions({ month, status, faculty, page: 1, pageSize: 100000, sort: 'name' });
  return {
    title: `Payment report: ${monthLabel(month)}`,
    columns: [
      { key: 'full_name', label: 'Student' }, { key: 'student_number', label: 'Student ID' }, { key: 'faculty', label: 'Faculty' },
      { key: 'month', label: 'Month' }, { key: 'amount_due', label: 'Amount due', money: true }, { key: 'amount_paid', label: 'Amount paid', money: true },
      { key: 'balance', label: 'Balance', money: true }, { key: 'percent_paid', label: '% paid' }, { key: 'status', label: 'Status' },
    ],
    rows: r.rows,
    summary: [['Students billed', r.total], ['Total due', r.totals.due, 'money'], ['Total paid', r.totals.paid, 'money'], ['Outstanding', r.totals.balance, 'money']],
  };
}

async function mealReport(from, to, { mealType, q } = {}, tz) {
  const r = await require('./meals').listMeals({ from, to, mealType, q, page: 1, pageSize: 100000, sort: 'oldest' });
  return {
    title: `Meal report: ${from} to ${to}`,
    columns: [
      { key: 'full_name', label: 'Student' }, { key: 'student_number', label: 'Student ID' }, { key: 'meal_date', label: 'Date' },
      { key: 'meal_type', label: 'Meal' }, { key: 'time', label: 'Time' }, { key: 'staff_name', label: 'Staff' },
      { key: 'location', label: 'Location' }, { key: 'status', label: 'Status' },
    ],
    rows: r.rows.map((x) => ({ ...x, time: new Date(x.served_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }) })),
    summary: [['Total meals', r.total], ['Lunches', r.counts.lunch], ['Dinners', r.counts.dinner]],
  };
}

async function attendanceReport(from, to, now, filters) {
  const r = await attendanceSummary(from, to, now, filters);
  return {
    title: `Attendance report: ${r.from} to ${r.to}`,
    columns: [
      { key: 'full_name', label: 'Student' }, { key: 'student_number', label: 'Student ID' }, { key: 'faculty', label: 'Faculty' },
      { key: 'days_present', label: 'Days present' }, { key: 'days_absent', label: 'Days absent' }, { key: 'lunches', label: 'Lunches' },
      { key: 'dinners', label: 'Dinners' }, { key: 'percent', label: 'Attendance %' },
    ],
    rows: r.rows,
    summary: [['Days in range', r.days], ['Students', r.rows.length], ['Average attendance', `${r.average_percent}%`]],
  };
}

async function monthlyReport(month, now) {
  await payments.refreshStatuses(now);
  const db = getDb();
  const { today } = await ctx(now);
  const { start, end } = monthRange(month);
  const plan = await payments.planByMonth(month);
  const reg = (await db.get("SELECT COUNT(*) c FROM students WHERE status != 'REJECTED' AND registration_date <= ?", [end])).c;
  const active = (await db.get("SELECT COUNT(*) c FROM students WHERE status = 'ACTIVE'")).c;
  const money = await db.get(`SELECT COALESCE(SUM(amount_due),0) due, COALESCE(SUM(amount_paid),0) paid,
      COUNT(*) FILTER (WHERE status='PAID') paid_n, COUNT(*) FILTER (WHERE status='PARTIALLY_PAID') partial_n,
      COUNT(*) FILTER (WHERE status='UNPAID') unpaid_n, COUNT(*) FILTER (WHERE status='OVERDUE') overdue_n
    FROM subscriptions WHERE payment_plan_id = ?`, [plan ? plan.id : -1]);
  const meals = await db.get(`SELECT COUNT(*) FILTER (WHERE meal_type='LUNCH') lunch, COUNT(*) FILTER (WHERE meal_type='DINNER') dinner
    FROM meal_records WHERE meal_date BETWEEN ? AND ?`, [start, end]);
  const att = await attendanceSummary(start, end < today ? end : today, now);
  const data = {
    month, month_label: monthLabel(month), has_plan: Boolean(plan),
    total_registered: reg, total_active: active,
    total_due: money.due, total_revenue: money.paid, total_unpaid: money.due - money.paid,
    paid_students: money.paid_n, partial_students: money.partial_n, unpaid_students: money.unpaid_n, overdue_students: money.overdue_n,
    total_lunches: meals.lunch, total_dinners: meals.dinner, total_meals: meals.lunch + meals.dinner,
    average_attendance: start > today ? 0 : att.average_percent, days_counted: start > today ? 0 : att.days,
  };
  return {
    title: `Monthly report: ${monthLabel(month)}`,
    data,
    columns: [{ key: 'metric', label: 'Metric' }, { key: 'value', label: 'Value' }],
    rows: [
      ['Total registered students', data.total_registered], ['Total active students', data.total_active],
      ['Total amount billed', data.total_due, 'money'], ['Total revenue collected', data.total_revenue, 'money'], ['Total unpaid amount', data.total_unpaid, 'money'],
      ['Students fully paid', data.paid_students], ['Students partially paid', data.partial_students], ['Students unpaid', data.unpaid_students], ['Students overdue', data.overdue_students],
      ['Total lunches served', data.total_lunches], ['Total dinners served', data.total_dinners], ['Total meals served', data.total_meals],
      ['Average attendance', `${data.average_attendance}% over ${data.days_counted} day(s)`],
    ].map(([metric, value, kind]) => ({ metric, value, _money: kind === 'money' })),
    summary: [],
  };
}

module.exports = { dashboard, attendanceForDate, attendanceSummary, paymentReport, mealReport, attendanceReport, monthlyReport };
