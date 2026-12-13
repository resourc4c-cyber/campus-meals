'use strict';
const settings = require('../services/settings');
const { toCsv, toPdf, frenchReport } = require('../utils/export');

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const ip = (req) => req.ip;

async function sendReport(req, res, report, filename) {
  const format = req.query.format;
  const language = req.validQuery.language || 'en';
  const localizedReport = language === 'fr' ? frenchReport(report) : report;
  const s = settings.getAll();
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

module.exports = { wrap, ip, sendReport };
