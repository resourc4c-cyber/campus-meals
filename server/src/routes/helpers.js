'use strict';
const express = require('express');
const settings = require('../services/settings');
const { toCsv, toPdf, frenchReport } = require('../utils/export');

const wrap = (fn) => (req, res, next) => {
  try {
    Promise.resolve(fn(req, res, next)).catch(next);
  } catch (error) {
    next(error);
  }
};
const ip = (req) => req.ip;

const VERBS = ['get', 'post', 'put', 'patch', 'delete', 'all', 'use'];

function wrapArg(arg) {
  if (Array.isArray(arg)) return arg.map(wrapArg);
  // Leave paths, mounted sub-routers (they have .handle) and 4-argument error handlers alone.
  if (typeof arg !== 'function' || typeof arg.handle === 'function' || arg.length === 4) return arg;
  return wrap(arg);
}

/**
 * An Express Router whose handlers and middleware may be async: a rejected promise or a thrown
 * error is forwarded to next(), so it reaches the app's error handler instead of becoming an
 * unhandled rejection (Express 4 does not do this by itself).
 */
function createRouter() {
  const router = express.Router();
  for (const verb of VERBS) {
    const original = router[verb].bind(router);
    router[verb] = (...args) => original(...args.map(wrapArg));
  }
  return router;
}

async function sendReport(req, res, report, filename) {
  const format = req.query.format;
  const language = req.validQuery.language || 'en';
  const localizedReport = language === 'fr' ? frenchReport(report) : report;
  const s = await settings.getAll();
  if (format === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}.csv"`);
    return res.send(toCsv(localizedReport, s.currency, language));
  }
  if (format === 'pdf') {
    const buf = await toPdf(localizedReport, {
      institution: s.institution_name, currency: s.currency, generatedBy: req.user.full_name,
      generatedAt: req.now.toLocaleString(language === 'fr' ? 'fr-FR' : 'en-GB', { timeZone: s.timezone, dateStyle: 'medium', timeStyle: 'short' }),
      language,
    });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}.pdf"`);
    return res.send(buf);
  }
  return res.json(report);
}

module.exports = { wrap, ip, sendReport, createRouter };
