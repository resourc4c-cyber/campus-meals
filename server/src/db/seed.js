'use strict';
/* eslint-disable no-console */
// Resets the database and fills it with realistic demo data relative to *today*,
// so the dashboard always looks alive whenever you run it.
const fs = require('fs');

process.env.CM_QUIET = '1';
const config = require('../config/env');

if (config.dbPath !== ':memory:') {
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(config.dbPath + suffix)) fs.rmSync(config.dbPath + suffix);
  }
}

const { getDb, getSystemDb, closeDb } = require('./index');
const { hashPassword, randomCode } = require('../utils/crypto');
const { localParts, addDays, localToUtc, toMinutes } = require('../utils/time');
const settings = require('../services/settings');
const students = require('../services/students');
const payments = require('../services/payments');
const users = require('../services/users');
const meals = require('../services/meals');
const notifications = require('../services/notifications');
const qr = require('../services/qr');

// Deterministic randomness so every seed produces the same story.
function rng(seed) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20260927);

const PASSWORDS = { admin: 'Admin@2026', staff: 'Staff@2026', student: 'Student@2026' };

function run() {
  const db = getDb();
  getSystemDb().prepare(`INSERT OR IGNORE INTO users (public_id, email, password_hash, role_id, full_name)
    VALUES ('PLATFORM-DEMO', 'platform@campusmeals.test', ?, 1, 'Platform Administrator')`)
    .run(hashPassword('Platform@2026'));
  const realNow = new Date();
  const tz = settings.get('timezone');
  const today = localParts(realNow, tz);
  const monthOf = (offset) => {
    const [y, m] = today.month.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7);
  };
  const months = [monthOf(-2), monthOf(-1), monthOf(0)];
  const nextMonth = monthOf(1);

  // ---------------- Users ----------------
  const adminId = Number(db.prepare(`INSERT INTO users (public_id, email, password_hash, role_id, full_name, phone) VALUES (?, ?, ?, 1, ?, ?)`)
    .run(`USR-${randomCode(10)}`, 'admin@campusmeals.test', hashPassword(PASSWORDS.admin), 'Marie Claire Uwera', '+250788100200').lastInsertRowid);
  db.prepare('INSERT INTO staff (user_id, staff_number, position, location) VALUES (?, ?, ?, ?)').run(adminId, 'ADM-001', 'Dining Services Manager', 'Main Cafeteria');
  const admin = { id: adminId, full_name: 'Marie Claire Uwera', email: 'admin@campusmeals.test' };

  const staffSeed = [
    ['Jean Bosco Habyarimana', 'staff@campusmeals.test', 'STF-101', 'Cashier / scanner', 'Main Cafeteria'],
    ['Solange Mukeshimana', 'solange.m@campusmeals.test', 'STF-102', 'Serving line lead', 'Main Cafeteria'],
    ['Emmanuel Nkurunziza', 'emmanuel.n@campusmeals.test', 'STF-103', 'Scanner', 'Annex Dining Hall'],
  ];
  const staffUsers = staffSeed.map(([full_name, email, staff_number, position, location]) =>
    users.create({ full_name, email, staff_number, position, location, role: 'STAFF', password: PASSWORDS.staff, phone: `+2507881${String(Math.floor(rand() * 90000) + 10000)}` }, admin, 'seed').user);
  users.create({ full_name: 'Innocent Rukundo', email: 'innocent.r@campusmeals.test', staff_number: 'STF-104', position: 'Scanner (former)', location: 'Annex Dining Hall', role: 'STAFF', password: PASSWORDS.staff }, admin, 'seed');
  const formerStaff = db.prepare(`SELECT id FROM users WHERE email = 'innocent.r@campusmeals.test'`).get();
  db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(formerStaff.id);

  // ---------------- Meal plans ----------------
  const plan = (code, name, l, d, fee) => Number(db.prepare(`INSERT INTO meal_plans (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES (?, ?, ?, ?, ?)`).run(code, name, l, d, fee).lastInsertRowid);
  const FULL = plan('FULL', 'Full board (lunch + dinner)', 1, 1, 30000);
  const LUNCH = plan('LUNCH', 'Lunch only', 1, 0, 18000);
  const DINNER = plan('DINNER', 'Dinner only', 0, 1, 15000);

  // ---------------- Students ----------------
  // [name, gender, faculty, program, code, year, plan, scenario]
  // Scenarios: PAID (all months paid), PARTIAL (partly paid this month, within grace or overdue), OVERDUE (nothing this month),
  // AWAITING (approved, no payment), PENDING (self-registered), INACTIVE, SUSPENDED
  const people = [
    ['Aline Uwase', 'FEMALE', 'Science & Technology', 'BSc Computer Science', 'CS', 3, FULL, 'PAID'],
    ['Jean Claude Niyonzima', 'MALE', 'Science & Technology', 'BSc Computer Science', 'CS', 2, FULL, 'PAID'],
    ['Divine Mukamana', 'FEMALE', 'Medicine & Health Sciences', 'BSc Nursing', 'NU', 1, FULL, 'PAID'],
    ['Eric Habimana', 'MALE', 'Business & Economics', 'BBA Accounting', 'BA', 4, LUNCH, 'PAID'],
    ['Grace Ingabire', 'FEMALE', 'Education', 'BEd Mathematics', 'ED', 2, FULL, 'PAID'],
    ['Patrick Nshimiyimana', 'MALE', 'Science & Technology', 'BSc Civil Engineering', 'CE', 3, FULL, 'PAID'],
    ['Claudine Uwimana', 'FEMALE', 'Arts & Social Sciences', 'BA Journalism', 'JM', 1, DINNER, 'PAID'],
    ['Olivier Mugisha', 'MALE', 'Business & Economics', 'BCom Finance', 'FN', 2, FULL, 'PAID'],
    ['Sandrine Iradukunda', 'FEMALE', 'Medicine & Health Sciences', 'BPharm Pharmacy', 'PH', 3, FULL, 'PAID'],
    ['Kevin Ishimwe', 'MALE', 'Science & Technology', 'BSc Information Systems', 'IS', 1, LUNCH, 'PAID'],
    ['Diane Umutoni', 'FEMALE', 'Education', 'BEd English', 'ED', 3, FULL, 'PAID'],
    ['Fabrice Hakizimana', 'MALE', 'Arts & Social Sciences', 'BA International Relations', 'IR', 2, FULL, 'PARTIAL'],
    ['Esther Mutoni', 'FEMALE', 'Business & Economics', 'BBA Marketing', 'BA', 1, FULL, 'PARTIAL'],
    ['Samuel Tuyishime', 'MALE', 'Science & Technology', 'BSc Electrical Engineering', 'EE', 4, FULL, 'OVERDUE'],
    ['Josiane Uwamahoro', 'FEMALE', 'Medicine & Health Sciences', 'BSc Nursing', 'NU', 2, LUNCH, 'AWAITING'],
    ['Moses Byiringiro', 'MALE', 'Education', 'BEd Physics', 'ED', 1, FULL, 'PENDING'],
    ['Chantal Nyirahabimana', 'FEMALE', 'Arts & Social Sciences', 'BA Sociology', 'SO', 1, DINNER, 'PENDING'],
    ['Thierry Kwizera', 'MALE', 'Business & Economics', 'BCom Finance', 'FN', 3, FULL, 'INACTIVE'],
    ['Alice Umuhoza', 'FEMALE', 'Science & Technology', 'BSc Computer Science', 'CS', 2, FULL, 'SUSPENDED'],
  ];

  // Create payment plans (billing months) first so approved students get billed.
  for (const m of [...months, nextMonth]) {
    payments.createPlan({ month: m, title: undefined, due_date: `${m}-05`, grace_days: 5 }, admin, 'seed', realNow);
  }

  const created = [];
  const counters = {};
  people.forEach(([name, gender, faculty, program, code, year, mealPlanId, scenario], i) => {
    const intake = 2027 - year; // year 1 => 2026 intake
    counters[code] = (counters[code] || 0) + 1;
    const studentNumber = `${intake}${code}${String(counters[code] + i * 3).padStart(3, '0')}`;
    const first = name.split(' ')[0].toLowerCase();
    const last = name.split(' ').slice(-1)[0].toLowerCase();
    const email = i === 0 ? 'student@campusmeals.test' : `${first}.${last}@student.campusmeals.test`;
    const regDate = addDays(`${months[0]}-01`, Math.floor(rand() * 10) - (scenario === 'PENDING' ? -55 : 20));
    const data = {
      full_name: name, student_number: studentNumber, phone: `+25078${String(8000000 + Math.floor(rand() * 999999)).slice(0, 7)}`,
      email, gender, faculty, program, year_of_study: year, registration_date: regDate > today.date ? today.date : regDate,
      meal_plan_id: mealPlanId, emergency_name: `Parent of ${name.split(' ')[0]}`, emergency_phone: `+25072${String(1000000 + Math.floor(rand() * 8999999))}`,
    };
    const selfReg = scenario === 'PENDING';
    const { student } = students.create(data, selfReg ? null : admin, { ip: 'seed', now: realNow, selfRegistered: selfReg, password: PASSWORDS.student });
    created.push({ ...student, scenario });
  });

  // ---------------- Payments ----------------
  const methods = ['MOBILE_MONEY', 'MOBILE_MONEY', 'MOBILE_MONEY', 'BANK_TRANSFER', 'CASH'];
  const payFull = (s, m, dayOffset) => {
    // Students in the story registered before these months, so bill them for past months too.
    const sub = payments.ensureSubscription(s.id, payments.planByMonth(m), realNow);
    const method = methods[Math.floor(rand() * methods.length)];
    let paidOn = addDays(`${m}-01`, dayOffset);
    if (paidOn > today.date) paidOn = today.date;
    const ref = method === 'CASH' ? undefined : `${method === 'MOBILE_MONEY' ? 'MP' : 'BK'}${m.replace('-', '')}${randomCode(6)}`;
    return (amount) => payments.recordPayment({ student_id: s.id, month: m, amount: amount ?? sub.amount_due, method, reference: ref, paid_on: paidOn, notes: null },
      admin, 'seed', realNow);
  };

  for (const s of created) {
    if (['PAID', 'PARTIAL', 'OVERDUE', 'INACTIVE', 'SUSPENDED'].includes(s.scenario)) {
      payFull(s, months[0], Math.floor(rand() * 5))();
      payFull(s, months[1], Math.floor(rand() * 6))();
    }
    if (s.scenario === 'PAID' || s.scenario === 'SUSPENDED') payFull(s, months[2], Math.floor(rand() * 6))();
    if (s.scenario === 'PARTIAL') {
      const sub = db.prepare(`SELECT sub.amount_due FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id WHERE sub.student_id = ? AND p.month = ?`).get(s.id, months[2]);
      payFull(s, months[2], 2)(Math.round(sub.amount_due / 2));
    }
  }
  // A few students pay next month in advance (one of them only half).
  for (const [i, frac] of [[0, 1], [2, 1], [4, 1], [9, 0.5]]) {
    const s2 = created[i];
    const sub = payments.ensureSubscription(s2.id, payments.planByMonth(nextMonth), realNow);
    payments.recordPayment({ student_id: s2.id, month: nextMonth, amount: Math.round(sub.amount_due * frac), method: 'MOBILE_MONEY',
      reference: `MP${nextMonth.replace('-', '')}${randomCode(6)}`, paid_on: today.date, notes: 'Paid in advance' }, admin, 'seed', realNow);
  }

  // One refunded (duplicate) payment in last month, re-paid correctly afterwards, to demo refunds.
  const refundTarget = created[7];
  const extra = db.prepare(`SELECT pay.id FROM payments pay JOIN subscriptions sub ON sub.id = pay.subscription_id JOIN payment_plans p ON p.id = sub.payment_plan_id
    WHERE pay.student_id = ? AND p.month = ?`).get(refundTarget.id, months[1]);
  payments.refundPayment(extra.id, 'Paid by mistake with the wrong mobile money number; student re-paid', admin, 'seed', realNow);
  payFull(refundTarget, months[1], 9)();

  // A fee adjustment (bursary), to show the audit trail.
  const bursary = db.prepare(`SELECT sub.id FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id WHERE sub.student_id = ? AND p.month = ?`).get(created[13].id, months[2]);
  payments.adjustSubscription(bursary.id, 25000, admin, 'Partial bursary approved by the Dean of Students', 'seed', realNow);

  // Status changes
  const byScenario = (sc) => created.filter((s) => s.scenario === sc);
  for (const s of byScenario('INACTIVE')) students.setStatus(s.id, 'INACTIVE', admin, { ip: 'seed', reason: 'Withdrew from the meal programme for the semester', now: realNow });
  for (const s of byScenario('SUSPENDED')) students.setStatus(s.id, 'SUSPENDED', admin, { ip: 'seed', reason: 'QR code shared with another student; under review', now: realNow });

  // ---------------- Meals (historic) ----------------
  const windows = settings.get('meal_windows');
  const insertMeal = db.prepare(`INSERT OR IGNORE INTO meal_records (student_id, meal_date, meal_type, served_at, staff_user_id, qr_token_id, location) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const upsertAtt = db.prepare(`INSERT INTO attendance (student_id, attend_date, first_seen_at, last_seen_at, lunch_served, dinner_served)
    VALUES (@sid, @d, @t, @t, @l, @dn) ON CONFLICT(student_id, attend_date) DO UPDATE SET last_seen_at = MAX(last_seen_at, @t),
    first_seen_at = MIN(first_seen_at, @t), lunch_served = MAX(lunch_served, @l), dinner_served = MAX(dinner_served, @dn)`);
  const insertScan = db.prepare(`INSERT INTO scan_attempts (student_id, qr_token_id, token_hint, meal_type, meal_date, result, message, staff_user_id, location, meal_record_id, scanned_at)
    VALUES (?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?, ?, ?)`);
  const planOf = { [FULL]: ['LUNCH', 'DINNER'], [LUNCH]: ['LUNCH'], [DINNER]: ['DINNER'] };
  const eaters = created.filter((s) => ['PAID', 'PARTIAL', 'OVERDUE', 'INACTIVE', 'SUSPENDED'].includes(s.scenario));
  const startDate = addDays(today.date, -45);

  db.transaction(() => {
    for (let d = startDate; d <= today.date; d = addDays(d, 1)) {
      const dMonth = d.slice(0, 7);
      const weekend = [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
      for (const s of eaters) {
        const current = dMonth === months[2];
        if (current && ['PARTIAL', 'OVERDUE', 'INACTIVE'].includes(s.scenario)) continue; // not eligible this month
        if (current && s.scenario === 'SUSPENDED' && d >= addDays(today.date, -3)) continue;
        if (s.scenario === 'INACTIVE' && dMonth === months[1] && d > `${months[1]}-20`) continue;
        const tok = db.prepare('SELECT id, token_hint FROM qr_tokens WHERE student_id = ? ORDER BY id LIMIT 1').get(s.id);
        for (const meal of planOf[s.meal_plan_id]) {
          const w = windows[meal];
          const offset = Math.floor(rand() * (toMinutes(w.end) - toMinutes(w.start) - 10));
          const mins = toMinutes(w.start) + offset;
          const hhmm = `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
          if (d === today.date && mins > today.minutes) continue; // don't invent the future
          const attendChance = weekend ? 0.55 : (meal === 'LUNCH' ? 0.86 : 0.78);
          if (rand() > attendChance) continue;
          const served = localToUtc(d, hhmm, tz).toISOString();
          const staff = staffUsers[Math.floor(rand() * staffUsers.length)];
          const info = insertMeal.run(s.id, d, meal, served, staff.id, tok ? tok.id : null, staff.location);
          if (!info.changes) continue;
          upsertAtt.run({ sid: s.id, d, t: served, l: meal === 'LUNCH' ? 1 : 0, dn: meal === 'DINNER' ? 1 : 0 });
          insertScan.run(s.id, tok ? tok.id : null, tok ? tok.token_hint : null, meal, d, `${meal === 'LUNCH' ? 'Lunch' : 'Dinner'} served to ${s.full_name}.`, staff.id, staff.location, info.lastInsertRowid, served);
        }
      }
    }
  })();

  // A few realistic rejections in the scan log (today / yesterday).
  const insertReject = db.prepare(`INSERT INTO scan_attempts (student_id, qr_token_id, token_hint, meal_type, meal_date, result, message, staff_user_id, location, scanned_at)
    VALUES (?, NULL, NULL, 'LUNCH', ?, ?, ?, ?, 'Main Cafeteria', ?)`);
  const yday = addDays(today.date, -1);
  const overdue = byScenario('OVERDUE')[0];
  const partial = byScenario('PARTIAL')[0];
  insertReject.run(overdue.id, yday, 'PAYMENT_OVERDUE', `${overdue.full_name}'s payment is overdue.`, staffUsers[0].id, localToUtc(yday, '12:31', tz).toISOString());
  insertReject.run(partial.id, yday, 'PAYMENT_NOT_VALID', `${partial.full_name}'s meal payment is only partly paid.`, staffUsers[1].id, localToUtc(yday, '12:44', tz).toISOString());
  insertReject.run(null, yday, 'INVALID_QR', 'This code is not a campus meal pass.', staffUsers[0].id, localToUtc(yday, '13:02', tz).toISOString());

  // Welcome notifications + reminders based on today's balances.
  for (const s of created.filter((x) => x.scenario === 'AWAITING')) {
    notifications.notify(s.user_id, { type: 'ACCOUNT_STATUS', title: 'Registration approved', message: 'Your registration was approved. Pay your monthly meal fee to activate your account and get your QR code.' });
  }
  payments.refreshStatuses(realNow);
  notifications.runReminders(realNow);

  // Make sure every active student has a live code (in case of expiry settings).
  for (const s of db.prepare(`SELECT id FROM students WHERE status = 'ACTIVE'`).all()) qr.ensure(s.id, admin, realNow);

  const counts = db.prepare(`SELECT (SELECT COUNT(*) FROM students) students, (SELECT COUNT(*) FROM payments) payments,
    (SELECT COUNT(*) FROM meal_records) meals, (SELECT COUNT(*) FROM notifications) notifications, (SELECT COUNT(*) FROM audit_logs) audit`).get();
  const cur = meals.currentMeal(realNow);
  closeDb();
  return { counts, months, today: today.date, currentMeal: cur.meal, created };
}

if (require.main === module) {
  const r = run();
  console.log('\nDemo data created');
  console.log(`  Billing months: ${r.months.join(', ')} + next month (today is ${r.today})`);
  console.log(`  ${r.counts.students} students, ${r.counts.payments} payments, ${r.counts.meals} meals, ${r.counts.notifications} notifications, ${r.counts.audit} audit entries\n`);
  console.log('  Sign in with:');
  console.log(`    Admin    admin@campusmeals.test     ${PASSWORDS.admin}`);
  console.log(`    Staff    staff@campusmeals.test     ${PASSWORDS.staff}`);
  console.log(`    Student  student@campusmeals.test   ${PASSWORDS.student}   (paid & active)`);
  console.log(`    Other students use firstname.lastname@student.campusmeals.test / ${PASSWORDS.student}\n`);
}

module.exports = { run, PASSWORDS };
