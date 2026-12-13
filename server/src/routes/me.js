'use strict';
const express = require('express');
const S = require('./schemas');
const { validate, requireRole, requireAuth } = require('../middleware');
const students = require('../services/students');
const payments = require('../services/payments');
const qr = require('../services/qr');
const meals = require('../services/meals');
const notifications = require('../services/notifications');
const settings = require('../services/settings');
const { notFound, badRequest } = require('../utils/errors');
const { wrap, ip } = require('./helpers');

const router = express.Router();

// ---- Notifications: every signed-in user ----
router.get('/notifications', requireAuth, (req, res) => {
  res.json({ rows: notifications.listForUser(req.user.id, { unreadOnly: req.query.unread === 'true' }), unread: notifications.unreadCount(req.user.id) });
});
router.post('/notifications/read-all', requireAuth, (req, res) => res.json({ updated: notifications.markRead(req.user.id, 'all', req.now) }));
router.post('/notifications/:id/read', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw badRequest('Invalid id.');
  res.json({ updated: notifications.markRead(req.user.id, id, req.now) });
});

// ---- Student self-service. The student id always comes from the session, never the request. ----
const student = express.Router();
student.use(requireRole('STUDENT'));

student.get('/overview', (req, res) => {
  payments.refreshStatuses(req.now);
  const d = students.detail(req.user.student_id, req.now);
  const { meal, windows } = meals.currentMeal(req.now);
  const s = settings.getAll();
  const served = d.meals.filter((m) => m.meal_date === meals.currentMeal(req.now).local.date).map((m) => m.meal_type);
  res.json({ ...d, today_served: served, current_meal: meal, meal_windows: windows, currency: s.currency, institution_name: s.institution_name,
    allow_partial_payment_meals: s.allow_partial_payment_meals });
});
student.get('/qr', wrap(async (req, res) => {
  const code = await qr.render(req.user.student_id);
  if (!code) throw notFound('Your QR code appears once your account is active (after your first monthly payment is recorded).');
  const s = students.getById(req.user.student_id);
  res.json({ ...code, full_name: s.full_name, student_number: s.student_number });
}));
student.get('/meals', (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  res.json(meals.listMeals({ studentId: req.user.student_id, page, pageSize: 50, month: undefined }));
});
student.patch('/profile', validate(S.profileUpdate), (req, res) => {
  res.json({ student: students.update(req.user.student_id, req.body, req.user, { ip: ip(req), reason: 'Self-service profile update' }) });
});

router.use('/student', student);
module.exports = router;
