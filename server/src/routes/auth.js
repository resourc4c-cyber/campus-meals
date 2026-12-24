'use strict';
const rateLimit = require('express-rate-limit');
const config = require('../config/env');
const S = require('./schemas');
const { validate, requireAuth, COOKIE } = require('../middleware');
const auth = require('../services/auth');
const students = require('../services/students');
const settings = require('../services/settings');
const { getDb, getSystemDb } = require('../db');
const { ip, createRouter } = require('./helpers');

const router = createRouter();

// Per-IP+email limiter slows password guessing without locking out a whole computer lab.
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}|${String(req.body?.email || '').toLowerCase()}`,
  handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many sign-in attempts. Wait 15 minutes and try again.' } }),
});
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: config.isTest ? 50 : 10, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many registrations from this device. Try again later.' } }),
});
const resetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 10,
  handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many password reset attempts. Try again later.' } }),
});

function setCookie(res, token) {
  // maxAge (relative) rather than an absolute date: the server-side session row holds the real expiry.
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, maxAge: config.sessionHours * 3600 * 1000, path: '/' });
}

router.post('/login', loginLimiter, validate(S.login), async (req, res) => {
  const result = await auth.login(req.body.email, req.body.password, { ip: ip(req), userAgent: req.get('user-agent'), now: req.now });
  if (result.twoFactorRequired) return res.json(result);
  const { token, user } = result;
  setCookie(res, token);
  res.json({ user });
});

router.post('/2fa/verify', loginLimiter, validate(S.twoFactorVerify), async (req, res) => {
  const result = await auth.verifyTwoFactor(req.body.challenge, req.body.code, { ip: ip(req), userAgent: req.get('user-agent'), now: req.now });
  setCookie(res, result.token);
  res.json({ user: result.user });
});

router.get('/2fa/status', requireAuth, async (req, res) => res.json(await auth.twoFactorStatus(req.user)));
router.post('/2fa/setup', requireAuth, async (req, res) => res.json(await auth.setupTwoFactor(req.user, req.now)));
router.post('/2fa/enable', requireAuth, validate(S.twoFactorEnable), async (req, res) =>
  res.json(await auth.enableTwoFactor(req.user, req.body.code, { ip: ip(req), now: req.now })));
router.post('/2fa/disable', requireAuth, validate(S.twoFactorEnable), async (req, res) =>
  res.json(await auth.disableTwoFactor(req.user, req.body.code, { ip: ip(req), now: req.now })));

router.post('/forgot-password', resetLimiter, validate(S.forgotPassword), async (req, res) => {
  res.json(await auth.requestPasswordReset(req.body.email, req.body.organization_slug, { ip: ip(req), now: req.now }));
});
router.post('/reset-password', resetLimiter, validate(S.resetPassword), async (req, res) => {
  res.json(await auth.resetPassword(req.body.token, req.body.new_password, { ip: ip(req), now: req.now }));
});

router.get('/organizations', async (_req, res) => {
  const rows = await getSystemDb().all(`SELECT slug, name FROM organizations
    WHERE is_active ORDER BY lower(name), id`);
  res.json({ rows });
});

router.post('/logout', async (req, res) => {
  await auth.logout(req.cookies[COOKIE], req.now);
  res.clearCookie(COOKIE, { path: '/' });
  res.json({ ok: true });
});

// Boot-time probe: always 200, so a signed-out visitor doesn't produce a console error.
router.get('/session', (req, res) => {
  if (!req.user) return res.json({ user: null });
  const { session_id: _sid, ...user } = req.user;
  return res.json({ user });
});

router.get('/me', requireAuth, (req, res) => {
  const { session_id: _s, ...user } = req.user;
  res.json({ user });
});

/** Public info for the login and registration screens. */
router.get('/meta', async (_req, res) => {
  const s = await settings.getAll();
  const plans = await getDb().all('SELECT id, name, monthly_fee, includes_lunch, includes_dinner FROM meal_plans WHERE is_active ORDER BY monthly_fee DESC, id');
  const faculties = (await getDb().all('SELECT DISTINCT faculty FROM students ORDER BY faculty')).map((r) => r.faculty);
  res.json({ institution_name: s.institution_name, academic_year: s.academic_year, currency: s.currency, meal_plans: plans, faculties, meal_windows: s.meal_windows });
});

router.post('/register', registerLimiter, validate(S.register), async (req, res) => {
  const { password, organization_slug: _organizationSlug, ...data } = req.body;
  const result = await students.create(data, null, { ip: ip(req), now: req.now, selfRegistered: true, password });
  res.status(201).json({ student: { full_name: result.student.full_name, student_number: result.student.student_number, status: result.student.status } });
});

router.post('/change-password', requireAuth, validate(S.changePassword), async (req, res) => {
  await auth.changePassword(req.user, req.body.current_password, req.body.new_password, { ip: ip(req), now: req.now });
  res.json({ ok: true });
});

module.exports = router;
