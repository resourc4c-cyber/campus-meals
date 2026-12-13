'use strict';
const { randomUUID } = require('crypto');
const { getSystemDb, getOrganizationDb, runWithDatabase } = require('../db');
const users = require('./users');
const { notFound, conflict, badRequest } = require('../utils/errors');

function platformAudit(actor, action, organizationId, details, ip) {
  getSystemDb().prepare(`INSERT INTO platform_audit_logs
    (user_id, user_label, action, org_id, details, ip) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(actor?.id || null, actor ? `${actor.full_name} <${actor.email}>` : null, action,
      organizationId || null, JSON.stringify(details || {}), ip || null);
}

function list() {
  const rows = getSystemDb().prepare('SELECT * FROM organizations ORDER BY created_at DESC').all();
  return rows.map((organization) => {
    const db = getOrganizationDb(organization);
    const counts = db.prepare(`SELECT
      (SELECT COUNT(*) FROM students) AS students,
      (SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'ADMIN'
        AND NOT EXISTS (SELECT 1 FROM platform_admin_links l WHERE l.tenant_user_id = u.id)) AS admins,
      (SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'STAFF'
        AND NOT EXISTS (SELECT 1 FROM platform_admin_links l WHERE l.tenant_user_id = u.id)) AS staff`).get();
    return { ...organization, ...counts };
  });
}

function create(data, actor, ip) {
  const registry = getSystemDb();
  if (registry.prepare('SELECT 1 FROM organizations WHERE slug = ? COLLATE NOCASE').get(data.slug)) {
    throw conflict('That organization slug is already in use.', { field: 'slug' });
  }

  const id = randomUUID();
  const organization = {
    id, slug: data.slug, name: data.name, db_key: randomUUID(), is_active: 1,
  };
  const tenantDb = getOrganizationDb(organization);
  tenantDb.prepare(`INSERT OR IGNORE INTO meal_plans
    (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES
    ('FULL', 'Full board (lunch + dinner)', 1, 1, 30000),
    ('LUNCH', 'Lunch only', 1, 0, 18000),
    ('DINNER', 'Dinner only', 0, 1, 15000)`).run();

  const initialAdmin = runWithDatabase(tenantDb, { organization, platform: false }, () => users.create({
    full_name: data.admin_full_name,
    email: data.admin_email,
    phone: data.admin_phone,
    role: 'ADMIN',
    position: 'Organization administrator',
    password: data.admin_password,
  }, null, ip));

  registry.prepare(`INSERT INTO organizations (id, slug, name, db_key, is_active)
    VALUES (?, ?, ?, ?, 1)`).run(id, data.slug, data.name, organization.db_key);
  platformAudit(actor, 'ORGANIZATION_CREATED', id, { slug: data.slug, name: data.name, admin_email: data.admin_email }, ip);
  return {
    organization: { ...organization, students: 0, admins: 1, staff: 0 },
    admin: { ...initialAdmin.user, temporary_password: initialAdmin.temporary_password },
  };
}

function setActive(id, isActive, actor, ip) {
  const registry = getSystemDb();
  const before = registry.prepare('SELECT * FROM organizations WHERE id = ?').get(id);
  if (!before) throw notFound('Organization not found.');
  if (before.id === 'default' && !isActive) throw badRequest('The default organization cannot be deactivated.');
  if (!isActive) {
    getOrganizationDb(before).prepare('UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL')
      .run(new Date().toISOString());
  }
  registry.prepare(`UPDATE organizations SET is_active = ?, updated_at = ? WHERE id = ?`)
    .run(isActive ? 1 : 0, new Date().toISOString(), id);
  platformAudit(actor, 'ORGANIZATION_STATUS_CHANGED', id, { was_active: !!before.is_active, is_active: isActive }, ip);
  return { ...before, is_active: isActive ? 1 : 0 };
}

function reset(id, confirmation, reason, actor, ip) {
  const registry = getSystemDb();
  const organization = registry.prepare('SELECT * FROM organizations WHERE id = ?').get(id);
  if (!organization) throw notFound('Organization not found.');
  if (confirmation !== organization.slug) throw badRequest('Confirmation must match the organization slug.');

  platformAudit(actor, 'ORGANIZATION_RESET_STARTED', id, { reason }, ip);
  const db = getOrganizationDb(organization);
  const studentSessionHashes = db.prepare(`SELECT se.token_hash FROM sessions se
    JOIN users u ON u.id = se.user_id JOIN roles r ON r.id = u.role_id
    WHERE r.name = 'STUDENT'`).all().map((row) => row.token_hash);
  const counts = db.transaction(() => {
    const deleted = {};
    for (const table of ['scan_attempts', 'meal_records', 'attendance', 'payments', 'subscriptions', 'qr_tokens', 'notifications']) {
      deleted[table] = db.prepare(`DELETE FROM ${table}`).run().changes;
    }
    deleted.students = db.prepare('DELETE FROM students').run().changes;
    deleted.student_users = db.prepare(`DELETE FROM users WHERE role_id = (SELECT id FROM roles WHERE name = 'STUDENT')`).run().changes;
    deleted.audit_logs = db.prepare('DELETE FROM audit_logs').run().changes;
    deleted.student_sessions = studentSessionHashes.length;
    return deleted;
  })();
  const removeSessionRoute = registry.prepare('DELETE FROM session_routes WHERE token_hash = ?');
  for (const tokenHash of studentSessionHashes) removeSessionRoute.run(tokenHash);
  platformAudit(actor, 'ORGANIZATION_RESET_COMPLETED', id, { reason, deleted: counts }, ip);
  return { organization: { id: organization.id, slug: organization.slug, name: organization.name }, deleted: counts };
}

function auditList() {
  return getSystemDb().prepare(`SELECT id, user_label, action, org_id, details, ip, created_at
    FROM platform_audit_logs ORDER BY id DESC LIMIT 500`).all();
}

module.exports = { list, create, setActive, reset, auditList };
