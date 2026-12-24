'use strict';
const { randomUUID } = require('crypto');
const { getSystemDb, getOrganizationDb, runWithDatabase } = require('../db');
const { migrateSchema } = require('../db/migrate');
const { quoteIdent } = require('../db/identifiers');
const { DEFAULT_MEAL_PLANS } = require('../db/defaults');
const users = require('./users');
const { notFound, conflict, badRequest } = require('../utils/errors');

// Tables emptied by an organization reset, in an order that respects foreign keys.
// Fixed list: nothing here ever comes from a request.
const RESET_TABLES = ['scan_attempts', 'meal_records', 'attendance', 'payments', 'subscriptions', 'qr_tokens', 'notifications'];

async function platformAudit(actor, action, organizationId, details, ip) {
  await getSystemDb().run(`INSERT INTO platform_audit_logs
    (user_id, user_label, action, org_id, details, ip) VALUES (?, ?, ?, ?, ?, ?)`,
  [actor?.id || null, actor ? `${actor.full_name} <${actor.email}>` : null, action,
    organizationId || null, JSON.stringify(details || {}), ip || null]);
}

async function list() {
  const rows = await getSystemDb().all('SELECT * FROM organizations ORDER BY created_at DESC, id');
  return Promise.all(rows.map(async (organization) => {
    const db = getOrganizationDb(organization);
    const counts = await db.get(`SELECT
      (SELECT COUNT(*) FROM students) AS students,
      (SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'ADMIN'
        AND NOT EXISTS (SELECT 1 FROM platform_admin_links l WHERE l.tenant_user_id = u.id)) AS admins,
      (SELECT COUNT(*) FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'STAFF'
        AND NOT EXISTS (SELECT 1 FROM platform_admin_links l WHERE l.tenant_user_id = u.id)) AS staff`);
    return { ...organization, ...counts };
  }));
}

/**
 * Create an organization. The new schema, its tables, default meal plans, the first
 * administrator and the registry row are ONE transaction: if any step fails, nothing is left
 * behind (no orphan schema, no half-registered organization).
 */
async function create(data, actor, ip) {
  const registry = getSystemDb();
  if (await registry.get('SELECT 1 AS x FROM organizations WHERE lower(slug) = lower(?)', [data.slug])) {
    throw conflict('That organization slug is already in use.', { field: 'slug' });
  }

  const id = randomUUID();
  const organization = {
    id, slug: data.slug, name: data.name, db_key: randomUUID(), is_active: 1,
  };
  // The schema name is derived from db_key (a server-generated UUID), never from the slug.
  const tenantDb = getOrganizationDb(organization);

  const initialAdmin = await registry.transaction(async () => {
    await migrateSchema(tenantDb, ['tenant']);
    for (const [code, name, lunch, dinner, fee] of DEFAULT_MEAL_PLANS) {
      await tenantDb.run('INSERT INTO meal_plans (code, name, includes_lunch, includes_dinner, monthly_fee) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
        [code, name, lunch, dinner, fee]);
    }
    const admin = await runWithDatabase(tenantDb, { organization, platform: false }, () => users.create({
      full_name: data.admin_full_name,
      email: data.admin_email,
      phone: data.admin_phone,
      role: 'ADMIN',
      position: 'Organization administrator',
      password: data.admin_password,
    }, null, ip));
    await registry.run('INSERT INTO organizations (id, slug, name, db_key, is_active) VALUES (?, ?, ?, ?, TRUE)',
      [id, data.slug, data.name, organization.db_key]);
    await platformAudit(actor, 'ORGANIZATION_CREATED', id, { slug: data.slug, name: data.name, admin_email: data.admin_email }, ip);
    return admin;
  });
  return {
    organization: { ...organization, students: 0, admins: 1, staff: 0 },
    admin: { ...initialAdmin.user, temporary_password: initialAdmin.temporary_password },
  };
}

async function setActive(id, isActive, actor, ip) {
  const registry = getSystemDb();
  const before = await registry.get('SELECT * FROM organizations WHERE id = ?', [id]);
  if (!before) throw notFound('Organization not found.');
  if (before.id === 'default' && !isActive) throw badRequest('The default organization cannot be deactivated.');
  await registry.transaction(async () => {
    if (!isActive) {
      await getOrganizationDb(before).run('UPDATE sessions SET revoked_at = ? WHERE revoked_at IS NULL', [new Date().toISOString()]);
    }
    await registry.run('UPDATE organizations SET is_active = ?, updated_at = ? WHERE id = ?', [Boolean(isActive), new Date().toISOString(), id]);
    await platformAudit(actor, 'ORGANIZATION_STATUS_CHANGED', id, { was_active: !!before.is_active, is_active: isActive }, ip);
  });
  return { ...before, is_active: isActive ? 1 : 0 };
}

async function reset(id, confirmation, reason, actor, ip) {
  const registry = getSystemDb();
  const organization = await registry.get('SELECT * FROM organizations WHERE id = ?', [id]);
  if (!organization) throw notFound('Organization not found.');
  if (confirmation !== organization.slug) throw badRequest('Confirmation must match the organization slug.');

  // Recorded outside the reset transaction on purpose: the attempt stays on record even if it fails.
  await platformAudit(actor, 'ORGANIZATION_RESET_STARTED', id, { reason }, ip);
  const db = getOrganizationDb(organization);
  const counts = await registry.transaction(async () => {
    const studentSessionHashes = (await db.all(`SELECT se.token_hash FROM sessions se
      JOIN users u ON u.id = se.user_id JOIN roles r ON r.id = u.role_id
      WHERE r.name = 'STUDENT'`)).map((row) => row.token_hash);
    const deleted = {};
    for (const table of RESET_TABLES) {
      deleted[table] = (await db.run(`DELETE FROM ${quoteIdent(table)}`)).rowCount;
    }
    deleted.students = (await db.run('DELETE FROM students')).rowCount;
    deleted.student_users = (await db.run("DELETE FROM users WHERE role_id = (SELECT id FROM roles WHERE name = 'STUDENT')")).rowCount;
    deleted.audit_logs = (await db.run('DELETE FROM audit_logs')).rowCount;
    deleted.student_sessions = studentSessionHashes.length;
    if (studentSessionHashes.length) {
      await registry.run('DELETE FROM session_routes WHERE token_hash = ANY(?::text[])', [studentSessionHashes]);
    }
    await platformAudit(actor, 'ORGANIZATION_RESET_COMPLETED', id, { reason, deleted }, ip);
    return deleted;
  });
  return { organization: { id: organization.id, slug: organization.slug, name: organization.name }, deleted: counts };
}

function auditList() {
  return getSystemDb().all(`SELECT id, user_label, action, org_id, details, ip, created_at
    FROM platform_audit_logs ORDER BY id DESC LIMIT 500`);
}

module.exports = { list, create, setActive, reset, auditList };
