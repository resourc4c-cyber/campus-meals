'use strict';
const express = require('express');
const S = require('./schemas');
const { validate, requireRole } = require('../middleware');
const organizations = require('../services/organizations');
const { ip } = require('./helpers');
const backups = require('../services/backups');
const { getSystemDb } = require('../db');

const router = express.Router();
router.use(requireRole('SUPER_ADMIN'));

router.get('/organizations', (_req, res) => res.json({ rows: organizations.list() }));
router.post('/organizations', validate(S.organizationCreate), (req, res) => {
  res.status(201).json(organizations.create(req.body, req.user, ip(req)));
});
router.patch('/organizations/:id', validate(S.organizationStatus), (req, res) => {
  res.json({ organization: organizations.setActive(req.params.id, req.body.is_active, req.user, ip(req)) });
});
router.post('/organizations/:id/reset', validate(S.organizationReset), (req, res) => {
  res.json(organizations.reset(req.params.id, req.body.confirmation, req.body.reason, req.user, ip(req)));
});
router.get('/audit', (_req, res) => res.json({ rows: organizations.auditList() }));
router.get('/backups', (_req, res) => res.json({ rows: backups.list() }));
router.post('/organizations/:id/backup', (req, res) => {
  const organization = getSystemDb().prepare('SELECT * FROM organizations WHERE id = ?').get(req.params.id);
  if (!organization) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Organization not found.' } });
  res.json(backups.create(organization));
});
router.get('/backups/:filename', (req, res) => {
  const filePath = backups.resolveFilename(req.params.filename);
  if (!filePath) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Backup not found.' } });
  res.download(filePath, req.params.filename);
});

module.exports = router;
