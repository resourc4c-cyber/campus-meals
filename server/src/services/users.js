'use strict';
const { getDb } = require('../db');
const audit = require('./audit');
const { hashPassword, randomCode } = require('../utils/crypto');
const { badRequest, conflict, notFound } = require('../utils/errors');

const ROLE_IDS = { ADMIN: 1, STAFF: 2 };

function list({ q, role, active }) {
  const where = [`r.name IN ('ADMIN','STAFF')`];
  const params = {};
  if (q) { where.push('(u.full_name LIKE @q OR u.email LIKE @q OR st.staff_number LIKE @q)'); params.q = `%${q}%`; }
  if (role) { where.push('r.name = @role'); params.role = role; }
  if (active === 'true' || active === 'false') { where.push('u.is_active = @active'); params.active = active === 'true' ? 1 : 0; }
  return getDb().prepare(`SELECT u.id, u.email, u.full_name, u.phone, u.is_active, u.last_login_at, u.created_at, r.name AS role,
      st.staff_number, st.position, st.location,
      u.custom_role_id, cr.name AS custom_role_name,
      (SELECT COUNT(*) FROM meal_records m WHERE m.staff_user_id = u.id) AS meals_served
    FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN staff st ON st.user_id = u.id
      LEFT JOIN custom_roles cr ON cr.id = u.custom_role_id
    WHERE ${where.join(' AND ')} AND NOT EXISTS (
      SELECT 1 FROM platform_admin_links l WHERE l.tenant_user_id = u.id
    ) ORDER BY r.name, u.full_name`).all(params);
}

function create(data, actor, ip) {
  const db = getDb();
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(data.email)) throw conflict(`The email ${data.email} is already in use.`, { field: 'email' });
  const staffNumber = data.staff_number || `STF-${randomCode(5)}`;
  if (db.prepare('SELECT 1 FROM staff WHERE staff_number = ?').get(staffNumber)) throw conflict(`Staff number ${staffNumber} is already in use.`, { field: 'staff_number' });
  const pwd = data.password || `Staff-${randomCode(4)}-${randomCode(4)}`;
  return db.transaction(() => {
    const info = db.prepare(`INSERT INTO users (public_id, email, password_hash, role_id, full_name, phone, custom_role_id) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(`USR-${randomCode(10)}`, data.email, hashPassword(pwd), ROLE_IDS[data.role], data.full_name, data.phone || null, data.custom_role_id || null);
    db.prepare('INSERT INTO staff (user_id, staff_number, position, location) VALUES (?, ?, ?, ?)')
      .run(info.lastInsertRowid, staffNumber, data.position || (data.role === 'ADMIN' ? 'Administrator' : 'Cafeteria staff'), data.location || null);
    audit.log({ actor, ip, action: 'USER_CREATED', entityType: 'user', entityId: info.lastInsertRowid,
      newValues: { email: data.email, role: data.role, full_name: data.full_name, staff_number: staffNumber } });
    return { user: list({}).find((u) => u.id === Number(info.lastInsertRowid)), temporary_password: data.password ? undefined : pwd };
  })();
}

function update(id, data, actor, { ip, reason, now }) {
  const db = getDb();
  const before = db.prepare(`SELECT u.*, r.name AS role, st.position, st.location FROM users u JOIN roles r ON r.id = u.role_id
    LEFT JOIN staff st ON st.user_id = u.id WHERE u.id = ? AND r.name IN ('ADMIN','STAFF')
    AND NOT EXISTS (SELECT 1 FROM platform_admin_links l WHERE l.tenant_user_id = u.id)`).get(id);
  if (!before) throw notFound('User not found.');
  if (id === actor.id && (data.is_active === false || (data.role && data.role !== before.role))) {
    throw badRequest('You cannot deactivate your own account or change your own role.');
  }
  if (data.email && data.email.toLowerCase() !== before.email.toLowerCase()
    && db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(data.email, id)) {
    throw conflict(`The email ${data.email} is already in use.`, { field: 'email' });
  }
  const next = { ...before, ...data };
  db.transaction(() => {
    db.prepare(`UPDATE users SET full_name = ?, email = ?, phone = ?, role_id = ?, is_active = ?, custom_role_id = ?, updated_at = ? WHERE id = ?`)
      .run(next.full_name, next.email, next.phone, ROLE_IDS[next.role], next.is_active ? 1 : 0, next.custom_role_id || null, now.toISOString(), id);
    db.prepare('UPDATE staff SET position = ?, location = ? WHERE user_id = ?').run(next.position, next.location, id);
    if (!next.is_active) db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now.toISOString(), id);
    const keys = ['full_name', 'email', 'phone', 'role', 'is_active', 'position', 'location'].filter((k) => k in data && data[k] !== before[k]);
    audit.log({ actor, ip, reason, action: 'USER_UPDATED', entityType: 'user', entityId: id,
      oldValues: Object.fromEntries(keys.map((k) => [k, before[k]])), newValues: Object.fromEntries(keys.map((k) => [k, next[k]])) });
  })();
  return list({}).find((u) => u.id === id);
}

function resetPassword(id, actor, { ip, now }) {
  const db = getDb();
  const u = db.prepare(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND r.name IN ('ADMIN','STAFF')
    AND NOT EXISTS (SELECT 1 FROM platform_admin_links l WHERE l.tenant_user_id = u.id)`).get(id);
  if (!u) throw notFound('User not found.');
  const pwd = `Staff-${randomCode(4)}-${randomCode(4)}`;
  db.prepare('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?').run(hashPassword(pwd), id);
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now.toISOString(), id);
  audit.log({ actor, ip, action: 'PASSWORD_RESET', entityType: 'user', entityId: id });
  return { temporary_password: pwd };
}

module.exports = { list, create, update, resetPassword };
