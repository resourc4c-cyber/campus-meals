'use strict';
const { getDb } = require('../db');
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
 * Returns the created row id, or null if it was a duplicate.
 */
function notify(userId, { type, title, message, dedupeKey = null, channels = ['IN_APP'], createdBy = null }) {
  const db = getDb();
  const user = db.prepare('SELECT id, email, phone FROM users WHERE id = ?').get(userId);
  if (!user) return null;
  let firstId = null;
  for (const channel of channels) {
    const key = dedupeKey ? `${dedupeKey}:${channel}` : null;
    let status = 'DELIVERED';
    if (channel !== 'IN_APP') {
      const p = providers[channel];
      if (p.configured()) {
        status = 'PENDING';
        p.send(channel === 'EMAIL' ? user.email : user.phone, title, message).catch(() => {
          db.prepare(`UPDATE notifications SET delivery_status = 'FAILED' WHERE dedupe_key = ?`).run(key);
        });
      } else { status = 'MOCK_SENT'; mockLog(channel, user, title); }
    }

    const info = db.prepare(`INSERT OR IGNORE INTO notifications (user_id, type, title, message, channel, delivery_status, dedupe_key, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, type, title, message, channel, status, key, createdBy);
    if (info.changes && firstId == null) firstId = Number(info.lastInsertRowid);
  }
  return firstId;
}

function fmtMoney(n) {
  return `${Number(n).toLocaleString('en-US')} ${settings.get('currency')}`;
}

function inWords(days) {
  if (days === 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

/** Scheduled job: payment-due, overdue and expiry reminders. Safe to run as often as you like. */
function runReminders(now) {
  const db = getDb();
  const s = settings.getAll();
  const today = localParts(now, s.timezone).date;
  const summary = { due: 0, overdue: 0, expiring: 0 };

  const subs = db.prepare(`
    SELECT sub.id, sub.amount_due, sub.amount_paid, sub.status, p.month, p.due_date, p.grace_days,
           st.user_id, st.full_name
    FROM subscriptions sub
    JOIN payment_plans p ON p.id = sub.payment_plan_id
    JOIN students st ON st.id = sub.student_id
    WHERE p.is_active = 1 AND st.status IN ('APPROVED','ACTIVE')`).all();

  for (const sub of subs) {
    const balance = sub.amount_due - sub.amount_paid;
    const label = monthLabel(sub.month);
    const daysToDue = daysBetween(today, sub.due_date);

    if (balance > 0 && sub.status !== 'OVERDUE' && s.reminder_days_before_due.includes(daysToDue)) {
      if (notify(sub.user_id, {
        type: 'PAYMENT_DUE', title: `${label} payment due ${inWords(daysToDue)}`,
        message: `Your ${label} meal payment is due ${inWords(daysToDue)}. Balance: ${fmtMoney(balance)}.`,
        dedupeKey: `due:${sub.id}:${daysToDue}`, channels: ['IN_APP', 'SMS'],
      })) summary.due += 1;
    }

    if (balance > 0 && sub.status === 'OVERDUE') {
      const overdueSince = addDays(sub.due_date, sub.grace_days + 1);
      const bucket = Math.floor(daysBetween(overdueSince, today) / s.overdue_reminder_interval_days);
      if (notify(sub.user_id, {
        type: 'PAYMENT_OVERDUE', title: `${label} payment overdue`,
        message: `Your ${label} meal payment is overdue. Outstanding balance: ${fmtMoney(balance)}. Meals are paused until it is paid.`,
        dedupeKey: `overdue:${sub.id}:${bucket}`, channels: ['IN_APP', 'SMS', 'EMAIL'],
      })) summary.overdue += 1;
    }

    // Paid this month but nothing paid for next month yet: warn 3 days before month end.
    if (balance <= 0 && sub.status === 'PAID') {
      const { end } = monthRange(sub.month);
      const left = daysBetween(today, end);
      if (left >= 0 && left <= 3) {
        const next = addDays(end, 1).slice(0, 7);
        const nextPaid = db.prepare(`SELECT 1 FROM subscriptions s2 JOIN payment_plans p2 ON p2.id = s2.payment_plan_id
          JOIN students st2 ON st2.id = s2.student_id WHERE st2.user_id = ? AND p2.month = ? AND s2.status = 'PAID'`).get(sub.user_id, next);
        if (!nextPaid && notify(sub.user_id, {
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
  return getDb().prepare(`SELECT id, type, title, message, channel, read_at, created_at FROM notifications
    WHERE user_id = ? AND channel = 'IN_APP' ${unreadOnly ? 'AND read_at IS NULL' : ''}
    ORDER BY id DESC LIMIT ?`).all(userId, limit);
}

function unreadCount(userId) {
  return getDb().prepare(`SELECT COUNT(*) c FROM notifications WHERE user_id = ? AND channel = 'IN_APP' AND read_at IS NULL`).get(userId).c;
}

function markRead(userId, id, now) {
  const db = getDb();
  if (id === 'all') {
    return db.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`).run(now.toISOString(), userId).changes;
  }
  return db.prepare(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND id = ? AND read_at IS NULL`).run(now.toISOString(), userId, id).changes;
}

function listAll({ q, type, channel, page = 1, pageSize = 50 }) {
  const where = [];
  const params = {};
  if (q) { where.push('(u.full_name LIKE @q OR u.email LIKE @q OR n.title LIKE @q)'); params.q = `%${q}%`; }
  if (type) { where.push('n.type = @type'); params.type = type; }
  if (channel) { where.push('n.channel = @channel'); params.channel = channel; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) c FROM notifications n JOIN users u ON u.id = n.user_id ${w}`).get(params).c;
  const rows = db.prepare(`SELECT n.*, u.full_name, u.email FROM notifications n JOIN users u ON u.id = n.user_id ${w}
    ORDER BY n.id DESC LIMIT @limit OFFSET @offset`).all({ ...params, limit: pageSize, offset: (page - 1) * pageSize });
  return { rows, total, page, pageSize };
}

/** Admin broadcast to a target group. */
function broadcast({ target, month, studentId, title, message, channels }, actor, now) {
  const db = getDb();
  let userIds = [];
  if (target === 'ALL_ACTIVE') {
    userIds = db.prepare(`SELECT user_id FROM students WHERE status = 'ACTIVE'`).all();
  } else if (target === 'UNPAID') {
    userIds = db.prepare(`SELECT st.user_id FROM subscriptions sub JOIN payment_plans p ON p.id = sub.payment_plan_id
      JOIN students st ON st.id = sub.student_id
      WHERE p.month = ? AND sub.status IN ('UNPAID','PARTIALLY_PAID','OVERDUE') AND st.status IN ('APPROVED','ACTIVE')`).all(month);
  } else if (target === 'STUDENT') {
    userIds = db.prepare('SELECT user_id FROM students WHERE id = ?').all(studentId);
  } else if (target === 'STAFF') {
    userIds = db.prepare(`SELECT u.id AS user_id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'STAFF' AND u.is_active = 1`).all();
  }
  const stamp = now.getTime();
  let sent = 0;
  for (const { user_id: uid } of userIds) {
    if (notify(uid, { type: 'ANNOUNCEMENT', title, message, channels, createdBy: actor.id, dedupeKey: `bc:${actor.id}:${stamp}:${uid}` })) sent += 1;
  }
  return { recipients: sent };
}

module.exports = { notify, runReminders, listForUser, unreadCount, markRead, listAll, broadcast, fmtMoney, providers, sendEmail };
