'use strict';
const { z } = require('zod');
const { getDb, DEFAULT_SETTINGS } = require('../db');
const audit = require('./audit');

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24-hour HH:MM');
const windowSchema = z.object({ start: hhmm, end: hhmm, enabled: z.boolean() })
  .refine((w) => w.start < w.end, { message: 'Start time must be before end time' });

const schema = z.object({
  institution_name: z.string().trim().min(2).max(120),
  academic_year: z.string().trim().regex(/^\d{4}\/\d{4}$/, 'Use the form 2026/2027'),
  timezone: z.string().refine((tz) => { try { Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'Unknown timezone'),
  currency: z.string().trim().min(3).max(3),
  meal_windows: z.object({ LUNCH: windowSchema, DINNER: windowSchema })
    .refine((w) => w.LUNCH.end <= w.DINNER.start, { message: 'Lunch must end before dinner starts' }),
  default_due_day: z.number().int().min(1).max(28),
  default_grace_days: z.number().int().min(0).max(31),
  allow_partial_payment_meals: z.boolean(),
  reminder_days_before_due: z.array(z.number().int().min(0).max(30)).max(5),
  overdue_reminder_interval_days: z.number().int().min(1).max(30),
  meal_confirmation_notifications: z.boolean(),
  qr_token_valid_days: z.number().int().min(0).max(1825),
  scanner_locations: z.array(z.string().trim().min(1).max(60)).min(1).max(10),
});

async function getAll() {
  const rows = await getDb().all('SELECT key, value FROM settings');
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    if (r.key in DEFAULT_SETTINGS) out[r.key] = JSON.parse(r.value);
  }
  return out;
}

async function get(key) {
  return (await getAll())[key];
}

async function update(partial, actor, reason, ip) {
  const current = await getAll();
  const merged = schema.parse({ ...current, ...partial });
  const db = getDb();
  const changed = Object.keys(partial).filter((k) => k in DEFAULT_SETTINGS
    && JSON.stringify(current[k]) !== JSON.stringify(merged[k]));
  await db.transaction(async () => {
    for (const k of changed) {
      await db.run(`INSERT INTO settings (key, value, updated_by, updated_at)
        VALUES (?, ?, ?, iso_now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
      [k, JSON.stringify(merged[k]), actor.id]);
    }
    if (changed.length) {
      await audit.log({
        actor, ip, action: 'SETTINGS_UPDATED', entityType: 'settings', entityId: changed.join(','),
        oldValues: Object.fromEntries(changed.map((k) => [k, current[k]])),
        newValues: Object.fromEntries(changed.map((k) => [k, merged[k]])),
        reason,
      });
    }
  });
  return merged;
}

module.exports = { getAll, get, update, schema };
