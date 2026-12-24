'use strict';
const S = require('./schemas');
const { validate, requireRole } = require('../middleware');
const organizations = require('../services/organizations');
const { ip, createRouter } = require('./helpers');
const backups = require('../services/backups');
const { getSystemDb } = require('../db');

const router = createRouter();
router.use(requireRole('SUPER_ADMIN'));

router.get('/organizations', async (_req, res) => res.json({ rows: await organizations.list() }));
router.post('/organizations', validate(S.organizationCreate), async (req, res) => {
  res.status(201).json(await organizations.create(req.body, req.user, ip(req)));
});
router.patch('/organizations/:id', validate(S.organizationStatus), async (req, res) => {
  res.json({ organization: await organizations.setActive(req.params.id, req.body.is_active, req.user, ip(req)) });
});
router.post('/organizations/:id/reset', validate(S.organizationReset), async (req, res) => {
  res.json(await organizations.reset(req.params.id, req.body.confirmation, req.body.reason, req.user, ip(req)));
});
router.get('/audit', async (_req, res) => res.json({ rows: await organizations.auditList() }));
router.get('/backups', async (_req, res) => res.json({ rows: await backups.list() }));
router.post('/organizations/:id/backup', async (req, res) => {
  const organization = await getSystemDb().get('SELECT * FROM organizations WHERE id = ?', [req.params.id]);
  if (!organization) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Organization not found.' } });
  res.json(await backups.create(organization));
});
router.get('/backups/:filename', (req, res) => {
  const filePath = backups.resolveFilename(req.params.filename);
  if (!filePath) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Backup not found.' } });
  res.download(filePath, req.params.filename);
});

module.exports = router;
