'use strict';
const S = require('./schemas');
const { validate, requireRole, requireAuth } = require('../middleware');
const students = require('../services/students');
const payments = require('../services/payments');
const qr = require('../services/qr');
const meals = require('../services/meals');
const notifications = require('../services/notifications');
const settings = require('../services/settings');
const { notFound, badRequest } = require('../utils/errors');
const { ip, createRouter } = require('./helpers');

const router = createRouter();

// ---- Notifications: every signed-in user ----
router.get('/notifications', requireAuth, async (req, res) => {
  res.json({ rows: await notifications.listForUser(req.user.id, { unreadOnly: req.query.unread === 'true' }), unread: await notifications.unreadCount(req.user.id) });
});
router.post('/notifications/read-all', requireAuth, async (req, res) => res.json({ updated: await notifications.markRead(req.user.id, 'all', req.now) }));
router.post('/notifications/:id/read', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) throw badRequest('Invalid id.');
  res.json({ updated: await notifications.markRead(req.user.id, id, req.now) });
});

// ---- Student self-service. The student id always comes from the session, never the request. ----
const student = createRouter();
student.use(requireRole('STUDENT'));

student.get('/overview', async (req, res) => {
  await payments.refreshStatuses(req.now);
  const d = await students.detail(req.user.student_id, req.now);
  const { meal, windows, local } = await meals.currentMeal(req.now);
  const s = await settings.getAll();
  const served = d.meals.filter((m) => m.meal_date === local.date).map((m) => m.meal_type);
  res.json({ ...d, today_served: served, current_meal: meal, meal_windows: windows, currency: s.currency, institution_name: s.institution_name,
    allow_partial_payment_meals: s.allow_partial_payment_meals });
});
student.get('/qr', async (req, res) => {
  const code = await qr.render(req.user.student_id);
  if (!code) throw notFound('Your QR code appears once your account is active (after your first monthly payment is recorded).');
  const s = await students.getById(req.user.student_id);
  res.json({ ...code, full_name: s.full_name, student_number: s.student_number });
});
student.get('/meals', async (req, res) => {
  const page = Math.max(1, Number(req.query.page) || 1);
  res.json(await meals.listMeals({ studentId: req.user.student_id, page, pageSize: 50, month: undefined }));
});
student.patch('/profile', validate(S.profileUpdate), async (req, res) => {
  res.json({ student: await students.update(req.user.student_id, req.body, req.user, { ip: ip(req), reason: 'Self-service profile update' }) });
});

router.use('/student', student);
module.exports = router;
