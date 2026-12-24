'use strict';
const { getDb, afterCommit } = require('../db');
const config = require('../config/env');
const settings = require('./settings');
const nodemailer = require('nodemailer');
const { localParts, addDays, daysBetween, monthLabel, monthRange } = require('../utils/time');

// ---------- Delivery providers ----------
// In-app notifications are stored and shown in the app. Email/SMS go through a provider.
// Until real credentials are configured (NOTIFY_MODE=live + SMTP_URL / SMS_API_KEY),
// providers run in mock mode: nothing leaves the machine, and messages are marked MOCK_SENT.
const providers = {
  EMAIL: {
    configured: () => config.notifyMode === 'live' &&
      Boolean(config.smtpUrl || (config.smtpHost && config.smtpUser && config.smtpPass)),
    async send(to, title, message) {
      const transport = config.smtpUrl
        ? nodemailer.createTransport(config.smtpUrl)
        : nodemailer.createTransport({
          host: config.smtpHost,
          port: config.smtpPort,
          secure: config.smtpSecure,
          auth: { user: config.smtpUser, pass: config.smtpPass },
        });
      return transport.sendMail({
        from: config.smtpFrom || config.smtpUser,
        to,
        subject: title,
        text: message,
        html: `<p>${String(message).replace(/[&<>"']/g, (char) => ({
          '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
        }[char])).replace(/\n/g, '<br>')}</p>`,
      });
    },
  },
  SMS: {
    configured: () => config.notifyMode === 'live' && Boolean(config.smsApiKey),
    async send(/* phone, message */) {
      // Plug in an SMS gateway (e.g. Africa's Talking) here.
      throw new Error('Live SMS delivery is not wired to a provider yet.');
    },
  },
};

function mockLog(channel, user, title) {
  if (!config.isTest && !process.env.CM_QUIET) console.log(`[notify:mock] ${channel} -> ${user.email || user.phone}: ${title}`);
}

async function sendEmail(to, title, message) {
  if (!providers.EMAIL.configured()) return false;
  await providers.EMAIL.send(to, title, message);
  return true;
}

/**
 * Create a notification for a user. `dedupeKey` makes reminders idempotent:
 * running the reminder job twice never sends the same reminder twice.
 * Resolves to the created row id, or null if it was a duplicate.
 *
 * Email/SMS are handed to the provider only AFTER the surrounding transaction commits, so a
 * rolled-back action never sends a message, and a failed send can be recorded against a row that
 * is already visible.
 */
async function notify(userId, { type, title, message, dedupeKey = null, channels = ['IN_APP'], createdBy = null }) {
  const db = getDb();
  const user = await db.get('SELECT id, email, phone FROM users WHERE id = ?', [userId]);
  if (!user) return null;
  let firstId = null;
  for (const channel of channels) {
    const key = dedupeKey ? `${dedupeKey}:${channel}` : null;
    let status = 'DELIVERED';
    let live = null;
    if (channel !== 'IN_APP') {
      const p = providers[channel];
      if (p.configured()) { status = 'PENDING'; live = p; } else { status = 'MOCK_SENT'; mockLog(channel, user, title); }
    }

    const row = await db.get(`INSERT INTO notifications (user_id, type, title, message, channel, delivery_status, dedupe_key, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING RETURNING id`, [userId, type, title, message, channel, status, key, createdBy]);
    if (row && firstId == null) firstId = row.id;
    if (row && live) {
      const rowId = row.id;
      afterCommit(async () => {
        try {
          await live.send(channel === 'EMAIL' ? user.email : user.phone, title, message);
        } catch {
          await db.run("UPDATE notifications SET delivery_status = 'FAILED' WHERE id = ?", [rowId]);
        }
      });
    }
  }
  return firstId;
}

function fmtMoney(n, currency) {
  return `${Number(n).toLocaleString('en-US')} ${currency}`;
}

/** Resolves to (n) => "1,000 RWF" using the organization's configured currency. */
async function moneyFormatter() {
  const currency = await settings.get('currency');
  return (n) => fmtMoney(n, currency);
}

function inWords(days) {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

/** Scheduled job: payment-due, overdue and expiry reminders. Safe to run as often as you like. */
async function runReminders(now) {
  const db = getDb();
  const s = await settings.getAll();
  const money = (n) => fmtMoney(n, s.currency);
  const today = localParts(now, s.timezone).date;
  const summary = { due: 0, overdue: 0, expiring: 0 };

  const subs = await db.all(`
    SELECT sub.id, sub.amount_due, sub.amount_paid, sub.status, p.month, p.due_date, p.grace_days,
           st.user_id, st.full_name
    FROM subscriptions sub
    JOIN payment_plans p ON p.id = sub.payment_plan_id
    JOIN students st ON st.id = sub.student_id
    WHERE p.is_active AND st.status IN ('APPROVED','ACTIVE')
    ORDER BY sub.id`);

  for (const sub of subs) {
    const balance = sub.amount_due - sub.amount_paid;
    const label = monthLabel(sub.month);
    const daysToDue = daysBetween(today, sub.due_date);

    if (balance > 0 && sub.status !== 'OVERDUE' && s.reminder_days_before_due.includes(daysToDue)) {
      if (await notify(sub.user_id, {
        type: 'PAYMENT_DUE', title: `${label} payment due ${inWords(daysToDue)}`,
        message: `Your ${label} meal payment is due ${inWords(daysToDue)}. Balance: ${money(balance)}.`,
        dedupeKey: `due:${sub.id}:${daysToDue}`, channels: ['IN_APP', 'SMS'],
      })) summary.due += 1;
    }

    if (balance > 0 && sub.status === 'OVERDUE') {
      const overdueSince = addDays(sub.due_date, sub.grace_days + 1);
      const bucket = Math.floor(daysBetween(overdueSince, today) / s.overdue_reminder_interval_days);
      if (await notify(sub.user_id, {
        type: 'PAYMENT_OVERDUE', title: `${label} payment overdue`,
        message: `Your ${label} meal payment is overdue. Outstanding balance: ${money(balance)}. Meals are paused until it is paid.`,
        dedupeKey: `overdue:${sub.id}:${bucket}`, channels: ['IN_APP', 'SMS', 'EMAIL'],
      })) summary.overdue += 1;
    }

    // Paid this month but nothing paid for next month yet: warn 3 days before month end.
    if (balance <= 0 && sub.status === 'PAID') {
      const { end } = monthRange(sub.month);
      const left = daysBetween(today, end);
      if (left >= 0 && left <= 3) {
        const next = addDays(end, 1).slice(0, 7);
        const nextPaid = await db.get(`SELECT 1 AS x FROM subscriptions s2 JOIN payment_plans p2 ON p2.id = s2.payment_plan_id
          JOIN students st2 ON st2.id = s2.student_id WHERE st2.user_id = ? AND p2.month = ? AND s2.status = 'PAID'`, [sub.user_id, next]);
        if (!nextPaid && await notify(sub.user_id, {
          type: 'SUBSCRIPTION_EXPIRING', title: 'Meal subscription ending soon',
          message: `Your meal subscription expires ${left === 0 ? 'today' : `in ${left} day${left === 1 ? '' : 's'}`}. Pay for ${monthLabel(next)} to keep eating without interruption.`,
          dedupeKey: `expiry:${sub.id}`,
        })) summary.expiring += 1;
      }
    }
  }
  return summary;
}

function listForUser(userId, { unreadOnly = false, limit = 50 } = {}) {
  return getDb().all(`SELECT id, type, title, message, channel, read_at, created_at FROM notifications
    WHERE user_id = ? AND channel = 'IN_APP' ${unreadOnly ? 'AND read_at IS NULL' : ''}
    ORDER BY id DESC LIMIT ?`, [userId, limit]);
}

async function unreadCount(userId) {
  return (await getDb().get(`SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND channel = 'IN_APP' AND read_at IS NULL`, [userId])).c;
}

async function markRead(userId, id, now) {
  const db = getDb();
  if (id === 'all') {
    return (await db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', [now.toISOString(), userId])).rowCount;
  }
  return (await db.run('UPDATE notifications SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL', [now.toISOString(), userId, id])).rowCount;
}

async function listAll({ q, type, channel, page = 1, pageSize = 50 }) {
  const where = [];
  const params = {};
  if (q) { where.push('(u.full_name ILIKE @q OR u.email ILIKE @q OR n.title ILIKE @q)'); params.q = `%${q}%`; }
  if (type) { where.push('n.type = @type'); params.type = type; }
  if (channel) { where.push('n.channel = @channel'); params.channel = channel; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = (await db.get(`SELECT COUNT(*) c FROM notifications n JOIN users u ON u.id = n.user_id ${w}`, params)).c;
  const rows = await db.all(`SELECT n.*, u.full_name, u.email FROM notifications n JOIN users u ON u.id = n.user_id ${w}
    ORDER BY n.id DESC LIMIT @limit OFFSET @offset`, { ...params, limit: pageSize, offset: (page - 1) * pageSize });
  return { rows, total, page, pageSize };
}

/** Admin broadcast to a target group. All-or-nothing: either every recipient is notified or none. */
async function broadcast({ target, month, studentId, title, message, channels }, actor, now) {
  const db = getDb();
  let userIds = [];
  if (target === 'ALL_ACTIVE') {
    userIds = await db.all("SELECT user_id FROM students WHERE status = 'ACTIVE' ORDER BY id");
  } else if (target === 'UNPAID') {
    userIds = await db.all(`SELECT st.user_id FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id
      JOIN students st ON st.id = sub.student_id
      WHERE p.month = ? AND sub.status IN ('UNPAID','PARTIALLY_PAID','OVERDUE') AND st.status IN ('APPROVED','ACTIVE') ORDER BY st.id`, [month]);
  } else if (target === 'STUDENT') {
    userIds = await db.all('SELECT user_id FROM students WHERE id = ?', [studentId]);
  } else if (target === 'STAFF') {
    userIds = await db.all("SELECT u.id AS user_id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'STAFF' AND u.is_active ORDER BY u.id");
  }
  const stamp = now.getTime();
  let sent = 0;
  await db.transaction(async () => {
    for (const { user_id: uid } of userIds) {
      if (await notify(uid, { type: 'ANNOUNCEMENT', title, message, channels, createdBy: actor.id, dedupeKey: `bc:${actor.id}:${stamp}:${uid}` })) sent += 1;
    }
  });
  return { recipients: sent };
}

module.exports = { notify, runReminders, listForUser, unreadCount, markRead, listAll, broadcast, fmtMoney, moneyFormatter, providers, sendEmail };
