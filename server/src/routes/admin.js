'use strict';
const express = require('express');
const S = require('./schemas');
const { validate, requireRole, idParam } = require('../middleware');
const students = require('../services/students');
const payments = require('../services/payments');
const qr = require('../services/qr');
const users = require('../services/users');
const settings = require('../services/settings');
const audit = require('../services/audit');
const analytics = require('../services/analytics');
const notifications = require('../services/notifications');
const meals = require('../services/meals');
const customRoles = require('../services/customRoles');
const backups = require('../services/backups');
const { getDatabaseContext } = require('../db');
const { localParts } = require('../utils/time');
const { notFound, badRequest } = require('../utils/errors');
const { wrap, ip, sendReport } = require('./helpers');

const router = express.Router();
router.use(requireRole('ADMIN'));

router.get('/backups', (_req, res) => res.json({ rows: backups.list() }));
router.post('/backups', (req, res) => {
  const context = getDatabaseContext();
  const organization = context?.organization;
  if (!organization) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Select an organization before creating a backup.' } });
  res.json(backups.create(organization));
});
router.get('/backups/:filename', (req, res) => {
  const filePath = backups.resolveFilename(req.params.filename);
  if (!filePath) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Backup not found.' } });
  res.download(filePath, req.params.filename);
});

// Named custom roles and permission assignments for organization users.
router.get('/roles', (_req, res) => res.json({ rows: customRoles.list(), permissions: customRoles.ALLOWED }));
router.post('/roles', validate(S.customRoleCreate), (req, res) => res.status(201).json(customRoles.create(req.body.name, req.body.permissions)));
router.patch('/roles/:id', idParam(), validate(S.customRoleCreate.partial()), (req, res) =>
  res.json(customRoles.update(req.params.id, req.body.name, req.body.permissions)));
router.delete('/roles/:id', idParam(), (req, res) => res.json(customRoles.remove(req.params.id)));

// ---------------- Students ----------------
router.get('/students', validate(S.studentList, 'query'), (req, res) => {
  payments.refreshStatuses(req.now);
  res.json(students.list(req.validQuery, req.now));
});
router.post('/students', validate(S.studentCreate), (req, res) => {
  res.status(201).json(students.create(req.body, req.user, { ip: ip(req), now: req.now }));
});
router.get('/students/:id', idParam(), (req, res) => {
  payments.refreshStatuses(req.now);
  res.json(students.detail(req.params.id, req.now));
});
router.patch('/students/:id', idParam(), validate(S.studentUpdate), (req, res) => {
  const { reason, ...data } = req.body;
  res.json({ student: students.update(req.params.id, data, req.user, { ip: ip(req), reason }) });
});
router.post('/students/:id/status', idParam(), validate(S.studentStatus), (req, res) => {
  if (['INACTIVE', 'SUSPENDED', 'REJECTED'].includes(req.body.status) && !req.body.reason) {
    throw badRequest('Give a reason when deactivating, suspending or rejecting a student.', { field: 'reason' });
  }
  res.json({ student: students.setStatus(req.params.id, req.body.status, req.user, { ip: ip(req), reason: req.body.reason, now: req.now }) });
});
router.get('/students/:id/qr', idParam(), wrap(async (req, res) => {
  students.getById(req.params.id);
  const code = await qr.render(req.params.id);
  if (!code) throw notFound('This student has no active QR code. Codes are issued when the account becomes active.');
  res.json(code);
}));
router.post('/students/:id/qr', idParam(), validate(S.refund), wrap(async (req, res) => {
  const s = students.getById(req.params.id);
  if (s.status !== 'ACTIVE') throw badRequest('Only active students can be issued a QR code.');
  qr.issue(s.id, req.user, req.now, req.body.reason);
  res.json(await qr.render(s.id));
}));
router.post('/students/:id/reset-password', idParam(), (req, res) => {
  res.json(students.resetPassword(req.params.id, req.user, { ip: ip(req), now: req.now }));
});

// ---------------- Meal plan types ----------------
router.get('/meal-plans', (_req, res) => res.json({ rows: payments.listMealPlans() }));
router.post('/meal-plans', validate(S.mealPlanCreate), (req, res) => res.status(201).json(payments.createMealPlan(req.body, req.user, ip(req))));
router.patch('/meal-plans/:id', idParam(), validate(S.mealPlanUpdate), (req, res) => {
  const { reason, ...data } = req.body;
  res.json(payments.updateMealPlan(req.params.id, data, req.user, reason, ip(req)));
});

// ---------------- Monthly payment plans ----------------
router.get('/payment-plans', (req, res) => { payments.refreshStatuses(req.now); res.json({ rows: payments.listPlans() }); });
router.post('/payment-plans', validate(S.paymentPlanCreate), (req, res) => res.status(201).json(payments.createPlan(req.body, req.user, ip(req), req.now)));
router.patch('/payment-plans/:id', idParam(), validate(S.paymentPlanUpdate), (req, res) => {
  const { reason, ...data } = req.body;
  res.json(payments.updatePlan(req.params.id, data, req.user, reason, ip(req), req.now));
});

// ---------------- Balances & payments ----------------
router.get('/subscriptions', validate(S.z.object({
  month: S.blankToUndef(S.month), status: S.blankToUndef(S.z.enum(['PAID', 'PARTIALLY_PAID', 'UNPAID', 'OVERDUE', 'REFUNDED'])),
  q: S.z.string().trim().max(100).optional(), faculty: S.blankToUndef(S.z.string().max(80)), page: S.page, pageSize: S.pageSize,
  sort: S.blankToUndef(S.z.enum(['name', 'balance', 'status', 'month'])),
}), 'query'), (req, res) => {
  payments.refreshStatuses(req.now);
  res.json(payments.listSubscriptions(req.validQuery));
});
router.patch('/subscriptions/:id', idParam(), validate(S.subscriptionAdjust), (req, res) => {
  res.json(payments.adjustSubscription(req.params.id, req.body.amount_due, req.user, req.body.reason, ip(req), req.now));
});
router.get('/payments', validate(S.z.object({
  q: S.z.string().trim().max(100).optional(), method: S.blankToUndef(S.z.enum(['CASH', 'MOBILE_MONEY', 'BANK_TRANSFER', 'CARD'])),
  status: S.blankToUndef(S.z.enum(['COMPLETED', 'REFUNDED'])), month: S.blankToUndef(S.month), from: S.blankToUndef(S.date), to: S.blankToUndef(S.date),
  studentId: S.blankToUndef(S.z.coerce.number().int()), page: S.page, pageSize: S.pageSize, sort: S.blankToUndef(S.z.enum(['recent', 'amount', 'name'])),
}), 'query'), (req, res) => res.json(payments.listPayments(req.validQuery)));
router.post('/payments', validate(S.paymentCreate), (req, res) => {
  const key = req.get('Idempotency-Key');
  if (key && !/^[A-Za-z0-9-]{8,64}$/.test(key)) throw badRequest('Invalid Idempotency-Key header.');
  const { payment, replayed } = payments.recordPayment(req.body, req.user, ip(req), req.now, key);
  res.status(replayed ? 200 : 201).json({ payment, replayed });
});
router.post('/payments/:id/refund', idParam(), validate(S.refund), (req, res) => {
  res.json({ payment: payments.refundPayment(req.params.id, req.body.reason, req.user, ip(req), req.now) });
});

// ---------------- Dashboard, attendance, reports ----------------
router.get('/dashboard', (req, res) => res.json(analytics.dashboard(req.now)));

router.get('/attendance', validate(S.z.object({
  date: S.blankToUndef(S.date), q: S.z.string().trim().max(100).optional(), faculty: S.blankToUndef(S.z.string().max(80)),
  presence: S.blankToUndef(S.z.enum(['PRESENT', 'ABSENT'])),
}), 'query'), (req, res) => {
  const q = req.validQuery;
  const date = q.date || localParts(req.now, settings.get('timezone')).date;
  res.json(analytics.attendanceForDate(date, q));
});
router.get('/attendance/summary', validate(S.dateRange.and(S.z.object({ q: S.z.string().max(100).optional(), faculty: S.blankToUndef(S.z.string().max(80)) })), 'query'),
  (req, res) => res.json(analytics.attendanceSummary(req.validQuery.from, req.validQuery.to, req.now, req.validQuery)));

const fmt = S.z.object({
  format: S.blankToUndef(S.z.enum(['json', 'csv', 'pdf'])),
  language: S.blankToUndef(S.z.enum(['en', 'fr'])),
});
router.get('/reports/payments', validate(fmt.extend({ month: S.month, status: S.blankToUndef(S.z.enum(['PAID', 'PARTIALLY_PAID', 'UNPAID', 'OVERDUE', 'REFUNDED'])), faculty: S.blankToUndef(S.z.string().max(80)) }), 'query'),
  wrap((req, res) => sendReport(req, res, analytics.paymentReport(req.validQuery.month, req.validQuery, req.now), `payments-${req.validQuery.month}`)));
router.get('/reports/meals', validate(fmt.extend({ from: S.date, to: S.date, mealType: S.blankToUndef(S.z.enum(['LUNCH', 'DINNER'])), q: S.z.string().max(100).optional() }), 'query'),
  wrap((req, res) => sendReport(req, res, analytics.mealReport(req.validQuery.from, req.validQuery.to, req.validQuery, settings.get('timezone')), `meals-${req.validQuery.from}-to-${req.validQuery.to}`)));
router.get('/reports/attendance', validate(fmt.extend({ from: S.date, to: S.date, faculty: S.blankToUndef(S.z.string().max(80)) }), 'query'),
  wrap((req, res) => sendReport(req, res, analytics.attendanceReport(req.validQuery.from, req.validQuery.to, req.now, req.validQuery), `attendance-${req.validQuery.from}-to-${req.validQuery.to}`)));
router.get('/reports/monthly', validate(fmt.extend({ month: S.month }), 'query'),
  wrap((req, res) => sendReport(req, res, analytics.monthlyReport(req.validQuery.month, req.now), `monthly-${req.validQuery.month}`)));

// ---------------- Scan log ----------------
router.get('/scans', validate(S.z.object({ date: S.blankToUndef(S.date), result: S.blankToUndef(S.z.string().max(30)), page: S.page, pageSize: S.pageSize }), 'query'),
  (req, res) => res.json(meals.listScans(req.validQuery)));

// ---------------- Notifications (admin) ----------------
router.get('/notifications', validate(S.z.object({ q: S.z.string().max(100).optional(), type: S.blankToUndef(S.z.string().max(40)), channel: S.blankToUndef(S.z.enum(['IN_APP', 'EMAIL', 'SMS'])), page: S.page, pageSize: S.pageSize }), 'query'),
  (req, res) => res.json(notifications.listAll(req.validQuery)));
router.post('/notifications/broadcast', validate(S.broadcast), (req, res) => {
  const r = notifications.broadcast({ ...req.body, studentId: req.body.student_id }, req.user, req.now);
  audit.log({ actor: req.user, ip: ip(req), action: 'NOTIFICATION_BROADCAST', entityType: 'notification', newValues: { target: req.body.target, title: req.body.title, recipients: r.recipients } });
  res.json(r);
});
router.post('/notifications/run-reminders', (req, res) => {
  payments.refreshStatuses(req.now);
  const r = notifications.runReminders(req.now);
  audit.log({ actor: req.user, ip: ip(req), action: 'REMINDERS_RUN', entityType: 'notification', newValues: r });
  res.json(r);
});

// ---------------- Users / staff ----------------
router.get('/users', validate(S.z.object({ q: S.z.string().max(100).optional(), role: S.blankToUndef(S.z.enum(['ADMIN', 'STAFF'])), active: S.blankToUndef(S.z.enum(['true', 'false'])) }), 'query'),
  (req, res) => res.json({ rows: users.list(req.validQuery) }));
router.post('/users', validate(S.userCreate), (req, res) => res.status(201).json(users.create(req.body, req.user, ip(req))));
router.patch('/users/:id', idParam(), validate(S.userUpdate), (req, res) => {
  const { reason, ...data } = req.body;
  res.json({ user: users.update(req.params.id, data, req.user, { ip: ip(req), reason, now: req.now }) });
});
router.post('/users/:id/reset-password', idParam(), (req, res) => res.json(users.resetPassword(req.params.id, req.user, { ip: ip(req), now: req.now })));

// ---------------- Settings & audit ----------------
router.get('/settings', (_req, res) => res.json(settings.getAll()));
router.patch('/settings', (req, res) => {
  const { reason, ...partial } = req.body || {};
  if (typeof partial !== 'object' || Array.isArray(partial)) throw badRequest('Invalid settings payload.');
  const updated = settings.update(partial, req.user, typeof reason === 'string' ? reason.slice(0, 300) : undefined, ip(req));
  payments.refreshStatuses(req.now);
  res.json(updated);
});
router.get('/audit', validate(S.z.object({ q: S.z.string().max(100).optional(), action: S.blankToUndef(S.z.string().max(40)), entityType: S.blankToUndef(S.z.string().max(40)),
  from: S.blankToUndef(S.date), to: S.blankToUndef(S.date), page: S.page, pageSize: S.pageSize }), 'query'),
(req, res) => res.json(audit.list(req.validQuery)));

module.exports = router;
