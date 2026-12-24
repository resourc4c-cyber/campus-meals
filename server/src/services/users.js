'use strict';
const { getDb } = require('../db');
const audit = require('./audit');
const { hashPassword, randomCode } = require('../utils/crypto');
const { badRequest, conflict, notFound } = require('../utils/errors');

const ROLE_IDS = { ADMIN: 1, STAFF: 2 };

function list({ q, role, active }) {
  const where = ["r.name IN ('ADMIN','STAFF')"];
  const params = {};
  if (q) { where.push('(u.full_name ILIKE @q OR u.email ILIKE @q OR st.staff_number ILIKE @q)'); params.q = `%${q}%`; }
  if (role) { where.push('r.name = @role'); params.role = role; }
  if (active === 'true' || active === 'false') { where.push('u.is_active = @active'); params.active = active === 'true'; }
  return getDb().all(`SELECT u.id, u.email, u.full_name, u.phone, u.is_active, u.last_login_at, u.created_at, r.name AS role,
      st.staff_number, st.position, st.location,
      u.custom_role_id, cr.name AS custom_role_name,
      (SELECT COUNT(*) FROM meal_records m WHERE m.staff_user_id = u.id) AS meals_served
    FROM users u JOIN roles r ON r.id = u.role_id LEFT JOIN staff st ON st.user_id = u.id
      LEFT JOIN custom_roles cr ON cr.id = u.custom_role_id
    WHERE ${where.join(' AND ')} AND NOT EXISTS (
      SELECT 1 FROM platform_admin_links l WHERE l.tenant_user_id = u.id
    ) ORDER BY r.name, u.full_name, u.id`, params);
}

async function create(data, actor, ip) {
  const db = getDb();
  if (await db.get('SELECT 1 AS x FROM users WHERE lower(email) = lower(?)', [data.email])) throw conflict(`The email ${data.email} is already in use.`, { field: 'email' });
  const staffNumber = data.staff_number || `STF-${randomCode(5)}`;
  if (await db.get('SELECT 1 AS x FROM staff WHERE staff_number = ?', [staffNumber])) throw conflict(`Staff number ${staffNumber} is already in use.`, { field: 'staff_number' });
  const pwd = data.password || `Staff-${randomCode(4)}-${randomCode(4)}`;
  const passwordHash = hashPassword(pwd);
  return db.transaction(async () => {
    const info = await db.get(`INSERT INTO users (public_id, email, password_hash, role_id, full_name, phone, custom_role_id)
      VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [`USR-${randomCode(10)}`, data.email, passwordHash, ROLE_IDS[data.role], data.full_name, data.phone || null, data.custom_role_id || null]);
    await db.run('INSERT INTO staff (user_id, staff_number, position, location) VALUES (?, ?, ?, ?)',
      [info.id, staffNumber, data.position || (data.role === 'ADMIN' ? 'Administrator' : 'Cafeteria staff'), data.location || null]);
    await audit.log({ actor, ip, action: 'USER_CREATED', entityType: 'user', entityId: info.id,
      newValues: { email: data.email, role: data.role, full_name: data.full_name, staff_number: staffNumber } });
    return { user: (await list({})).find((u) => u.id === info.id), temporary_password: data.password ? undefined : pwd };
  });
}

async function update(id, data, actor, { ip, reason, now }) {
  const db = getDb();
  const before = await db.get(`SELECT u.*, r.name AS role, st.position, st.location FROM users u JOIN roles r ON r.id = u.role_id
    LEFT JOIN staff st ON st.user_id = u.id WHERE u.id = ? AND r.name IN ('ADMIN','STAFF')
    AND NOT EXISTS (SELECT 1 FROM platform_admin_links l WHERE l.tenant_user_id = u.id)`, [id]);
  if (!before) throw notFound('User not found.');
  if (id === actor.id && (data.is_active === false || (data.role && data.role !== before.role))) {
    throw badRequest('You cannot deactivate your own account or change your own role.');
  }
  if (data.email && data.email.toLowerCase() !== before.email.toLowerCase()
    && await db.get('SELECT 1 AS x FROM users WHERE lower(email) = lower(?) AND id <> ?', [data.email, id])) {
    throw conflict(`The email ${data.email} is already in use.`, { field: 'email' });
  }
  const next = { ...before, ...data };
  await db.transaction(async () => {
    await db.run('UPDATE users SET full_name = ?, email = ?, phone = ?, role_id = ?, is_active = ?, custom_role_id = ?, updated_at = ? WHERE id = ?',
      [next.full_name, next.email, next.phone, ROLE_IDS[next.role], Boolean(next.is_active), next.custom_role_id || null, now.toISOString(), id]);
    await db.run('UPDATE staff SET position = ?, location = ? WHERE user_id = ?', [next.position, next.location, id]);
    if (!next.is_active) await db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now.toISOString(), id]);
    const keys = ['full_name', 'email', 'phone', 'role', 'is_active', 'position', 'location'].filter((k) => k in data && data[k] !== before[k]);
    await audit.log({ actor, ip, reason, action: 'USER_UPDATED', entityType: 'user', entityId: id,
      oldValues: Object.fromEntries(keys.map((k) => [k, before[k]])), newValues: Object.fromEntries(keys.map((k) => [k, next[k]])) });
  });
  return (await list({})).find((u) => u.id === id);
}

async function resetPassword(id, actor, { ip, now }) {
  const db = getDb();
  const u = await db.get(`SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? AND r.name IN ('ADMIN','STAFF')
    AND NOT EXISTS (SELECT 1 FROM platform_admin_links l WHERE l.tenant_user_id = u.id)`, [id]);
  if (!u) throw notFound('User not found.');
  const pwd = `Staff-${randomCode(4)}-${randomCode(4)}`;
  const passwordHash = hashPassword(pwd);
  await db.transaction(async () => {
    await db.run('UPDATE users SET password_hash = ?, failed_logins = 0, locked_until = NULL WHERE id = ?', [passwordHash, id]);
    await db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now.toISOString(), id]);
    await audit.log({ actor, ip, action: 'PASSWORD_RESET', entityType: 'user', entityId: id });
  });
  return { temporary_password: pwd };
}

module.exports = { list, create, update, resetPassword };
