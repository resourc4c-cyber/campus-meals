'use strict';
const { getDb } = require('../db');
const { notFound, conflict } = require('../utils/errors');

const ALLOWED = new Set([
  'STUDENTS_MANAGE', 'PAYMENTS_MANAGE', 'MEALS_SCAN', 'ATTENDANCE_VIEW',
  'REPORTS_VIEW', 'NOTIFICATIONS_MANAGE', 'USERS_MANAGE', 'SETTINGS_MANAGE', 'AUDIT_VIEW',
]);

function list() {
  return getDb().prepare('SELECT id, name, permissions, created_at, updated_at FROM custom_roles ORDER BY name COLLATE NOCASE')
    .all().map((row) => ({ ...row, permissions: JSON.parse(row.permissions) }));
}

function create(name, permissions) {
  const db = getDb();
  if (db.prepare('SELECT 1 FROM custom_roles WHERE name = ? COLLATE NOCASE').get(name)) {
    throw conflict('A role with that name already exists.');
  }
  const clean = [...new Set(permissions.filter((permission) => ALLOWED.has(permission)))];
  const result = db.prepare('INSERT INTO custom_roles (name, permissions) VALUES (?, ?)').run(name, JSON.stringify(clean));
  return { id: Number(result.lastInsertRowid), name, permissions: clean };
}

function update(id, name, permissions) {
  const db = getDb();
  const before = db.prepare('SELECT * FROM custom_roles WHERE id = ?').get(id);
  if (!before) throw notFound('Custom role not found.');
  if (name && db.prepare('SELECT 1 FROM custom_roles WHERE name = ? COLLATE NOCASE AND id != ?').get(name, id)) {
    throw conflict('A role with that name already exists.');
  }
  const clean = permissions === undefined
    ? JSON.parse(before.permissions)
    : [...new Set(permissions.filter((permission) => ALLOWED.has(permission)))];
  db.prepare('UPDATE custom_roles SET name = ?, permissions = ?, updated_at = ? WHERE id = ?')
    .run(name || before.name, JSON.stringify(clean), new Date().toISOString(), id);
  return { id, name: name || before.name, permissions: clean };
}

function remove(id) {
  const db = getDb();
  if (!db.prepare('SELECT 1 FROM custom_roles WHERE id = ?').get(id)) throw notFound('Custom role not found.');
  db.prepare('UPDATE users SET custom_role_id = NULL WHERE custom_role_id = ?').run(id);
  db.prepare('DELETE FROM custom_roles WHERE id = ?').run(id);
  return { ok: true };
}

module.exports = { ALLOWED: [...ALLOWED], list, create, update, remove };
