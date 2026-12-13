'use strict';
const { getDb } = require('../db');

function log({ actor, action, entityType, entityId, oldValues, newValues, reason, ip }) {
  getDb().prepare(`INSERT INTO audit_logs (user_id, user_label, action, entity_type, entity_id, old_values, new_values, reason, ip)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    actor && actor.role !== 'SUPER_ADMIN' ? actor.id : null,
    actor ? `${actor.full_name} <${actor.email}>` : 'system',
    action,
    entityType || null,
    entityId != null ? String(entityId) : null,
    oldValues ? JSON.stringify(oldValues) : null,
    newValues ? JSON.stringify(newValues) : null,
    reason || null,
    ip || null,
  );
}

function list({ q, action, entityType, from, to, page = 1, pageSize = 50 }) {
  const where = [];
  const params = {};
  if (q) { where.push('(user_label LIKE @q OR action LIKE @q OR entity_id LIKE @q OR reason LIKE @q)'); params.q = `%${q}%`; }
  if (action) { where.push('action = @action'); params.action = action; }
  if (entityType) { where.push('entity_type = @entityType'); params.entityType = entityType; }
  if (from) { where.push('created_at >= @from'); params.from = from; }
  if (to) { where.push('created_at < @to'); params.to = `${to}T23:59:59.999Z`; }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const db = getDb();
  const total = db.prepare(`SELECT COUNT(*) c FROM audit_logs ${w}`).get(params).c;
  const rows = db.prepare(`SELECT * FROM audit_logs ${w} ORDER BY id DESC LIMIT @limit OFFSET @offset`)
    .all({ ...params, limit: pageSize, offset: (page - 1) * pageSize })
    .map((r) => ({ ...r, old_values: r.old_values && JSON.parse(r.old_values), new_values: r.new_values && JSON.parse(r.new_values) }));
  const actions = db.prepare('SELECT DISTINCT action FROM audit_logs ORDER BY action').all().map((r) => r.action);
  return { rows, total, page, pageSize, actions };
}

module.exports = { log, list };
