'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const S = require('./schemas');
const { validate, requirePermission } = require('../middleware');
const meals = require('../services/meals');
const settings = require('../services/settings');
const { getDb } = require('../db');
const { ip } = require('./helpers');

const router = express.Router();
router.use(requirePermission('MEALS_SCAN'));

// A busy line is ~1 scan every 2–3 seconds; 90/minute per staff account leaves headroom
// while stopping scripted brute-forcing of QR tokens.
const scanLimiter = rateLimit({
  windowMs: 60 * 1000, limit: 90, keyGenerator: (req) => `scan:${req.user.id}`, standardHeaders: 'draft-7', legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Scanning too fast. Wait a few seconds.' } }),
});

router.get('/scan/status', (req, res) => {
  const { meal, local, windows, timezone } = meals.currentMeal(req.now);
  const counts = getDb().prepare(`SELECT COUNT(*) FILTER (WHERE meal_type='LUNCH') lunch, COUNT(*) FILTER (WHERE meal_type='DINNER') dinner
    FROM meal_records WHERE meal_date = ?`).get(local.date);
  res.json({ current_meal: meal, date: local.date, time: local.time, timezone, windows, counts,
    locations: settings.get('scanner_locations'), default_location: req.user.staff_location || settings.get('scanner_locations')[0] });
});

router.post('/scan', scanLimiter, validate(S.scan), (req, res) => {
  const result = meals.scan({ payload: req.body.payload, mealType: req.body.meal_type, location: req.body.location }, req.user, { now: req.now, ip: ip(req) });
  res.json(result);
});

// Staff see today's records only; admins can query any date through /api/admin/meals-style filters here too.
router.get('/meals', validate(S.z.object({
  date: S.blankToUndef(S.date), from: S.blankToUndef(S.date), to: S.blankToUndef(S.date), q: S.z.string().trim().max(100).optional(),
  mealType: S.blankToUndef(S.z.enum(['LUNCH', 'DINNER'])), page: S.page, pageSize: S.pageSize, sort: S.blankToUndef(S.z.enum(['recent', 'name', 'oldest'])),
}), 'query'), (req, res) => {
  const q = { ...req.validQuery };
  if (req.user.role === 'STAFF') {
    q.date = meals.currentMeal(req.now).local.date;
    delete q.from; delete q.to;
  }
  res.json(meals.listMeals(q));
});

module.exports = router;
