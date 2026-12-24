'use strict';
/* eslint-disable no-console */
/**
 * Demo data for the DEFAULT organization, relative to *today*, so the dashboard looks alive.
 *
 *   npm run seed                                   add demo data to an EMPTY default organization
 *   npm run seed -- --reset --confirm=<schema>     wipe the default organization's data first, then seed
 *
 * Safety rules (this script used to delete the database file on every run; it no longer deletes anything):
 *   - It only ever runs when you run it. Starting the server never seeds.
 *   - Without --reset it refuses to touch a default organization that already has users or meal plans.
 *   - --reset empties ONLY the default organization's schema, and only if --confirm names that exact schema.
 *   - It refuses to run in production (it creates demo accounts with publicly known passwords) unless
 *     --allow-production is also given.
 */
process.env.CM_QUIET = '1';
const config = require('../config/env');
const { getDb, getSystemDb, getDefaultDb, initDatabase, closeDb, describeTarget } = require('./index');
const { quoteIdent } = require('./identifiers');
const { seedTenantReferenceData } = require('./migrate');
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

const PASSWORDS = { admin: 'Admin@2026', staff: 'Staff@2026', student: 'Student@2026' };

/** Tables of the default organization that hold data (everything except migration bookkeeping and the fixed roles). */
async function resettableTables(db) {
  return (await db.all(`SELECT table_name FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_type = 'BASE TABLE'
      AND table_name NOT IN ('schema_migrations', 'roles') ORDER BY table_name`)).map((r) => r.table_name);
}

async function isEmpty(db) {
  const r = await db.get('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM meal_plans) AS plans, (SELECT COUNT(*) FROM students) AS students');
  return r.users === 0 && r.plans === 0 && r.students === 0;
}

async function resetDefaultOrganization(db) {
  const tables = await resettableTables(db);
  await db.transaction(async () => {
    await db.exec(`TRUNCATE ${tables.map(quoteIdent).join(', ')} RESTART IDENTITY CASCADE`);
    await seedTenantReferenceData(db); // settings go back to the defaults, as a fresh database would have
  });
}

async function run() {
  const rand = rng(20260927);
  const db = getDb();
  await getSystemDb().run(`INSERT INTO users (public_id, email, password_hash, role_id, full_name)
    VALUES ('PLATFORM-DEMO', 'platform@campusmeals.test', ?, 1, 'Platform Administrator') ON CONFLICT DO NOTHING`,
  [hashPassword('Platform@2026')]);
  const realNow = new Date();
  const tz = await settings.get('timezone');
  const today = localParts(realNow, tz);
  const monthOf = (offset) => {
    const [y, m] = today.month.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 7);
  };
  const months = [monthOf(-2), monthOf(-1), monthOf(0)];
  const nextMonth = monthOf(1);

  // ---------------- Users ----------------
  const adminId = (await db.get('INSERT INTO users (public_id, email, password_hash, role_id, full_name, phone) VALUES (?, ?, ?, 1, ?, ?) RETURNING id',
    [`USR-${randomCode(10)}`, 'admin@campusmeals.test', hashPassword(PASSWORDS.admin), 'Marie Claire Uwera', '+250788100200'])).id;
  await db.run('INSERT INTO staff (user_id, staff_number, position, location) VALUES (?, ?, ?, ?)', [adminId, 'ADM-001', 'Dining Services Manager', 'Main Cafeteria']);
  const admin = { id: adminId, full_name: 'Marie Claire Uwera', email: 'admin@campusmeals.test' };

  const staffSeed = [
    ['Jean Bosco Habyarimana', 'staff@campusmeals.test', 'STF-101', 'Cashier / scanner', 'Main Cafeteria'],
    ['Solange Mukeshimana', 'solange.m@campusmeals.test', 'STF-102', 'Serving line lead', 'Main Cafeteria'],
    ['Emmanuel Nkurunziza', 'emmanuel.n@campusmeals.test', 'STF-103', 'Scanner', 'Annex Dining Hall'],
  ];
  const staffUsers = [];
  for (const [full_name, email, staff_number, position, location] of staffSeed) {
    staffUsers.push((await users.create({ full_name, email, staff_number, position, location, role: 'STAFF', password: PASSWORDS.staff, phone: `+2507881${String(Math.floor(rand() * 90000) + 10000)}` }, admin, 'seed')).user);
  }
  await users.create({ full_name: 'Innocent Rukundo', email: 'innocent.r@campusmeals.test', staff_number: 'STF-104', position: 'Scanner (former)', location: 'Annex Dining Hall', role: 'STAFF', password: PASSWORDS.staff }, admin, 'seed');
  const formerStaff = await db.get("SELECT id FROM users WHERE email = 'innocent.r@campusmeals.test'");
  await db.run('UPDATE users SET is_active = FALSE WHERE id = ?', [formerStaff.id]);

  // ---------------- Meal plans ----------------
  const plan = async (code, name, l, d, fee) => (await db.get('INSERT INTO meal_plans (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES (?, ?, ?, ?, ?) RETURNING id', [code, name, l, d, fee])).id;
  const FULL = await plan('FULL', 'Full board (lunch + dinner)', true, true, 30000);
  const LUNCH = await plan('LUNCH', 'Lunch only', true, false, 18000);
  const DINNER = await plan('DINNER', 'Dinner only', false, true, 15000);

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
    await payments.createPlan({ month: m, title: undefined, due_date: `${m}-05`, grace_days: 5 }, admin, 'seed', realNow);
  }

  const created = [];
  const counters = {};
  for (const [i, [name, gender, faculty, program, code, year, mealPlanId, scenario]] of people.entries()) {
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
    const { student } = await students.create(data, selfReg ? null : admin, { ip: 'seed', now: realNow, selfRegistered: selfReg, password: PASSWORDS.student });
    created.push({ ...student, scenario });
  }

  // ---------------- Payments ----------------
  const methods = ['MOBILE_MONEY', 'MOBILE_MONEY', 'MOBILE_MONEY', 'BANK_TRANSFER', 'CASH'];
  const payFull = async (s, m, dayOffset, amount) => {
    // Students in the story registered before these months, so bill them for past months too.
    const sub = await payments.ensureSubscription(s.id, await payments.planByMonth(m), realNow);
    const method = methods[Math.floor(rand() * methods.length)];
    let paidOn = addDays(`${m}-01`, dayOffset);
    if (paidOn > today.date) paidOn = today.date;
    const ref = method === 'CASH' ? undefined : `${method === 'MOBILE_MONEY' ? 'MP' : 'BK'}${m.replace('-', '')}${randomCode(6)}`;
    return payments.recordPayment({ student_id: s.id, month: m, amount: amount ?? sub.amount_due, method, reference: ref, paid_on: paidOn, notes: null },
      admin, 'seed', realNow);
  };

  for (const s of created) {
    if (['PAID', 'PARTIAL', 'OVERDUE', 'INACTIVE', 'SUSPENDED'].includes(s.scenario)) {
      await payFull(s, months[0], Math.floor(rand() * 5));
      await payFull(s, months[1], Math.floor(rand() * 6));
    }
    if (s.scenario === 'PAID' || s.scenario === 'SUSPENDED') await payFull(s, months[2], Math.floor(rand() * 6));
    if (s.scenario === 'PARTIAL') {
      const sub = await db.get('SELECT sub.amount_due FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id WHERE sub.student_id = ? AND p.month = ?', [s.id, months[2]]);
      await payFull(s, months[2], 2, Math.round(sub.amount_due / 2));
    }
  }
  // A few students pay next month in advance (one of them only half).
  for (const [i, frac] of [[0, 1], [2, 1], [4, 1], [9, 0.5]]) {
    const s2 = created[i];
    const sub = await payments.ensureSubscription(s2.id, await payments.planByMonth(nextMonth), realNow);
    await payments.recordPayment({ student_id: s2.id, month: nextMonth, amount: Math.round(sub.amount_due * frac), method: 'MOBILE_MONEY',
      reference: `MP${nextMonth.replace('-', '')}${randomCode(6)}`, paid_on: today.date, notes: 'Paid in advance' }, admin, 'seed', realNow);
  }

  // One refunded (duplicate) payment in last month, re-paid correctly afterwards, to demo refunds.
  const refundTarget = created[7];
  const extra = await db.get(`SELECT pay.id FROM payments pay JOIN subscriptions sub ON sub.id = pay.subscription_id JOIN payment_plans p ON p.id = sub.payment_plan_id
    WHERE pay.student_id = ? AND p.month = ?`, [refundTarget.id, months[1]]);
  await payments.refundPayment(extra.id, 'Paid by mistake with the wrong mobile money number; student re-paid', admin, 'seed', realNow);
  await payFull(refundTarget, months[1], 9);

  // A fee adjustment (bursary), to show the audit trail.
  const bursary = await db.get('SELECT sub.id FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id WHERE sub.student_id = ? AND p.month = ?', [created[13].id, months[2]]);
  await payments.adjustSubscription(bursary.id, 25000, admin, 'Partial bursary approved by the Dean of Students', 'seed', realNow);

  // Status changes
  const byScenario = (sc) => created.filter((s) => s.scenario === sc);
  for (const s of byScenario('INACTIVE')) await students.setStatus(s.id, 'INACTIVE', admin, { ip: 'seed', reason: 'Withdrew from the meal programme for the semester', now: realNow });
  for (const s of byScenario('SUSPENDED')) await students.setStatus(s.id, 'SUSPENDED', admin, { ip: 'seed', reason: 'QR code shared with another student; under review', now: realNow });

  // ---------------- Meals (historic) ----------------
  const windows = await settings.get('meal_windows');
  const planOf = { [FULL]: ['LUNCH', 'DINNER'], [LUNCH]: ['LUNCH'], [DINNER]: ['DINNER'] };
  const eaters = created.filter((s) => ['PAID', 'PARTIAL', 'OVERDUE', 'INACTIVE', 'SUSPENDED'].includes(s.scenario));
  const startDate = addDays(today.date, -45);
  const tokenOf = new Map();
  for (const s of eaters) tokenOf.set(s.id, await db.get('SELECT id, token_hint FROM qr_tokens WHERE student_id = ? ORDER BY id LIMIT 1', [s.id]));

  await db.transaction(async () => {
    for (let d = startDate; d <= today.date; d = addDays(d, 1)) {
      const dMonth = d.slice(0, 7);
      const weekend = [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
      for (const s of eaters) {
        const current = dMonth === months[2];
        if (current && ['PARTIAL', 'OVERDUE', 'INACTIVE'].includes(s.scenario)) continue; // not eligible this month
        if (current && s.scenario === 'SUSPENDED' && d >= addDays(today.date, -3)) continue;
        if (s.scenario === 'INACTIVE' && dMonth === months[1] && d > `${months[1]}-20`) continue;
        const tok = tokenOf.get(s.id);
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
          const info = await db.get(`INSERT INTO meal_records (student_id, meal_date, meal_type, served_at, staff_user_id, qr_token_id, location)
            VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`, [s.id, d, meal, served, staff.id, tok ? tok.id : null, staff.location]);
          if (!info) continue;
          await db.run(`INSERT INTO attendance (student_id, attend_date, first_seen_at, last_seen_at, lunch_served, dinner_served)
            VALUES (@sid, @d, @t, @t, @l, @dn) ON CONFLICT (student_id, attend_date) DO UPDATE SET
            last_seen_at = GREATEST(attendance.last_seen_at, EXCLUDED.last_seen_at),
            first_seen_at = LEAST(attendance.first_seen_at, EXCLUDED.first_seen_at),
            lunch_served = attendance.lunch_served OR EXCLUDED.lunch_served, dinner_served = attendance.dinner_served OR EXCLUDED.dinner_served`,
          { sid: s.id, d, t: served, l: meal === 'LUNCH', dn: meal === 'DINNER' });
          await db.run(`INSERT INTO scan_attempts (student_id, qr_token_id, token_hint, meal_type, meal_date, result, message, staff_user_id, location, meal_record_id, scanned_at)
            VALUES (?, ?, ?, ?, ?, 'APPROVED', ?, ?, ?, ?, ?)`, [s.id, tok ? tok.id : null, tok ? tok.token_hint : null, meal, d, `${meal === 'LUNCH' ? 'Lunch' : 'Dinner'} served to ${s.full_name}.`, staff.id, staff.location, info.id, served]);
        }
      }
    }
  });

  // A few realistic rejections in the scan log (today / yesterday).
  const insertReject = (...args) => db.run(`INSERT INTO scan_attempts (student_id, qr_token_id, token_hint, meal_type, meal_date, result, message, staff_user_id, location, scanned_at)
    VALUES (?, NULL, NULL, 'LUNCH', ?, ?, ?, ?, 'Main Cafeteria', ?)`, args);
  const yday = addDays(today.date, -1);
  const overdue = byScenario('OVERDUE')[0];
  const partial = byScenario('PARTIAL')[0];
  await insertReject(overdue.id, yday, 'PAYMENT_OVERDUE', `${overdue.full_name}'s payment is overdue.`, staffUsers[0].id, localToUtc(yday, '12:31', tz).toISOString());
  await insertReject(partial.id, yday, 'PAYMENT_NOT_VALID', `${partial.full_name}'s meal payment is only partly paid.`, staffUsers[1].id, localToUtc(yday, '12:44', tz).toISOString());
  await insertReject(null, yday, 'INVALID_QR', 'This code is not a campus meal pass.', staffUsers[0].id, localToUtc(yday, '13:02', tz).toISOString());

  // Welcome notifications + reminders based on today's balances.
  for (const s of created.filter((x) => x.scenario === 'AWAITING')) {
    await notifications.notify(s.user_id, { type: 'ACCOUNT_STATUS', title: 'Registration approved', message: 'Your registration was approved. Pay your monthly meal fee to activate your account and get your QR code.' });
  }
  await payments.refreshStatuses(realNow);
  await notifications.runReminders(realNow);

  // Make sure every active student has a live code (in case of expiry settings).
  for (const s of await db.all("SELECT id FROM students WHERE status = 'ACTIVE' ORDER BY id")) await qr.ensure(s.id, admin, realNow);

  const counts = await db.get(`SELECT (SELECT COUNT(*) FROM students) students, (SELECT COUNT(*) FROM payments) payments,
    (SELECT COUNT(*) FROM meal_records) meals, (SELECT COUNT(*) FROM notifications) notifications, (SELECT COUNT(*) FROM audit_logs) audit`);
  const cur = await meals.currentMeal(realNow);
  return { counts, months, today: today.date, currentMeal: cur.meal, created };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => args.includes(name);
  const confirm = (args.find((a) => a.startsWith('--confirm=')) || '').slice('--confirm='.length);
  const schema = getDefaultDb().schema;

  if (config.isProd && !flag('--allow-production')) {
    throw new Error('Refusing to seed in production: it creates demo accounts with publicly known passwords. Pass --allow-production only if you really mean it.');
  }
  await initDatabase();
  const db = getDefaultDb();
  console.log(`Target: ${describeTarget()}, schema "${schema}" (default organization)`);

  if (flag('--reset')) {
    if (confirm !== schema) {
      const tables = await db.transaction(() => resettableTables(db));
      throw new Error(`--reset would permanently DELETE all rows in these ${tables.length} tables of schema "${schema}": ${tables.join(', ')}.\n`
        + `Nothing else is touched (other organizations, the platform schema and any SQLite files are not affected).\n`
        + `To proceed, run again with:  --reset --confirm=${schema}`);
    }
    console.log(`Resetting schema "${schema}" (confirmed)...`);
    await resetDefaultOrganization(db);
  } else if (!(await isEmpty(db))) {
    throw new Error(`The default organization (schema "${schema}") already contains users, students or meal plans, so nothing was changed.\n`
      + 'The seed only fills an empty organization. To wipe it and start over run:  npm run seed -- --reset --confirm=' + schema);
  }
  return run();
}

if (require.main === module) {
  main()
    .then((r) => {
      console.log('\nDemo data created');
      console.log(`  Billing months: ${r.months.join(', ')} + next month (today is ${r.today})`);
      console.log(`  ${r.counts.students} students, ${r.counts.payments} payments, ${r.counts.meals} meals, ${r.counts.notifications} notifications, ${r.counts.audit} audit entries\n`);
      console.log('  Sign in with:');
      console.log(`    Admin    admin@campusmeals.test     ${PASSWORDS.admin}`);
      console.log(`    Staff    staff@campusmeals.test     ${PASSWORDS.staff}`);
      console.log(`    Student  student@campusmeals.test   ${PASSWORDS.student}   (paid & active)`);
      console.log(`    Other students use firstname.lastname@student.campusmeals.test / ${PASSWORDS.student}\n`);
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => closeDb());
}

module.exports = { run, main, PASSWORDS, resetDefaultOrganization };
