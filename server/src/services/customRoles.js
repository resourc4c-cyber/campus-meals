'use strict';
const { getDb } = require('../db');
const { notFound, conflict } = require('../utils/errors');

const ALLOWED = new Set([
  'STUDENTS_MANAGE', 'PAYMENTS_MANAGE', 'MEALS_SCAN', 'ATTENDANCE_VIEW',
  'REPORTS_VIEW', 'NOTIFICATIONS_MANAGE', 'USERS_MANAGE', 'SETTINGS_MANAGE', 'AUDIT_VIEW',
]);

async function list() {
  return (await getDb().all('SELECT id, name, permissions, created_at, updated_at FROM custom_roles ORDER BY lower(name)'))
    .map((row) => ({ ...row, permissions: JSON.parse(row.permissions) }));
}

async function create(name, permissions) {
  const db = getDb();
  if (await db.get('SELECT 1 AS x FROM custom_roles WHERE lower(name) = lower(?)', [name])) {
    throw conflict('A role with that name already exists.');
  }
  const clean = [...new Set(permissions.filter((permission) => ALLOWED.has(permission)))];
  const row = await db.get('INSERT INTO custom_roles (name, permissions) VALUES (?, ?) RETURNING id', [name, JSON.stringify(clean)]);
  return { id: row.id, name, permissions: clean };
}

async function update(id, name, permissions) {
  const db = getDb();
  const before = await db.get('SELECT * FROM custom_roles WHERE id = ?', [id]);
  if (!before) throw notFound('Custom role not found.');
  if (name && await db.get('SELECT 1 AS x FROM custom_roles WHERE lower(name) = lower(?) AND id <> ?', [name, id])) {
    throw conflict('A role with that name already exists.');
  }
  const clean = permissions === undefined
    ? JSON.parse(before.permissions)
    : [...new Set(permissions.filter((permission) => ALLOWED.has(permission)))];
  await db.run('UPDATE custom_roles SET name = ?, permissions = ?, updated_at = ? WHERE id = ?',
    [name || before.name, JSON.stringify(clean), new Date().toISOString(), id]);
  return { id, name: name || before.name, permissions: clean };
}

async function remove(id) {
  const db = getDb();
  if (!await db.get('SELECT 1 AS x FROM custom_roles WHERE id = ?', [id])) throw notFound('Custom role not found.');
  await db.transaction(async () => {
    await db.run('UPDATE users SET custom_role_id = NULL WHERE custom_role_id = ?', [id]);
    await db.run('DELETE FROM custom_roles WHERE id = ?', [id]);
  });
  return { ok: true };
}

module.exports = { ALLOWED: [...ALLOWED], list, create, update, remove };
