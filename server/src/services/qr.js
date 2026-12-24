'use strict';
const QRCode = require('qrcode');
const { getDb } = require('../db');
const settings = require('./settings');
const audit = require('./audit');
const { randomToken, encrypt, decrypt, qrTokenHash } = require('../utils/crypto');

// QR payload = "CMQR1:" + 32 random URL-safe characters (192 bits). No personal data.
const PREFIX = 'CMQR1:';
const PAYLOAD_RE = /^CMQR1:[A-Za-z0-9_-]{32}$/;

async function issue(studentId, actor, now, reason = 'Issued') {
  const db = getDb();
  const token = randomToken(24);
  const validDays = await settings.get('qr_token_valid_days');
  const expires = validDays > 0 ? new Date(now.getTime() + validDays * 86400000).toISOString() : null;
  return db.transaction(async () => {
    // Serialise concurrent re-issues for the same student (the partial unique index would
    // otherwise reject the second one with an error).
    await db.run('SELECT id FROM students WHERE id = ? FOR UPDATE', [studentId]);
    const revoked = (await db.run('UPDATE qr_tokens SET revoked_at = ?, revoke_reason = ? WHERE student_id = ? AND revoked_at IS NULL',
      [now.toISOString(), reason, studentId])).rowCount;
    const info = await db.get(`INSERT INTO qr_tokens (student_id, token_hash, token_enc, token_hint, created_by, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`, [studentId, qrTokenHash(token), encrypt(token), token.slice(0, 6), actor ? actor.id : null, now.toISOString(), expires]);
    await audit.log({ actor, action: revoked ? 'QR_REGENERATED' : 'QR_ISSUED', entityType: 'student', entityId: studentId, reason, newValues: { token_hint: token.slice(0, 6), expires_at: expires } });
    return info.id;
  });
}

function liveToken(studentId) {
  return getDb().get('SELECT * FROM qr_tokens WHERE student_id = ? AND revoked_at IS NULL', [studentId]);
}

/** Make sure an ACTIVE student has a usable code; resolves true if a new one was issued. */
async function ensure(studentId, actor, now) {
  const t = await liveToken(studentId);
  if (t && (!t.expires_at || t.expires_at > now.toISOString())) return false;
  await issue(studentId, actor, now, t ? 'Previous code expired' : 'Account activated');
  return true;
}

function readable(t) {
  try { return decrypt(t.token_enc); } catch { return null; }
}

async function render(studentId) {
  let t = await liveToken(studentId);
  if (!t) return null;
  let token = readable(t);
  if (!token) {
    // The stored code can't be decrypted: QR_SECRET was changed (or the row is damaged).
    // Such a code can no longer be verified at the scanner either, so issue a fresh one
    // for active students instead of failing. The audit log records why.
    const s = await getDb().get('SELECT status FROM students WHERE id = ?', [studentId]);
    if (!s || s.status !== 'ACTIVE') return null;
    await issue(studentId, null, new Date(), 'Previous code unreadable (QR_SECRET changed); reissued automatically');
    t = await liveToken(studentId);
    token = readable(t);
  }
  const payload = PREFIX + token;
  const png = await QRCode.toDataURL(payload, { errorCorrectionLevel: 'M', margin: 2, width: 480, color: { dark: '#0f2744', light: '#ffffff' } });
  return { payload, image: png, token_hint: t.token_hint, issued_at: t.created_at, expires_at: t.expires_at };
}

/** Resolve a scanned payload. Returns { token, reason } where reason is set when unusable. */
async function resolve(rawPayload, now) {
  const payload = String(rawPayload || '').trim();
  if (!PAYLOAD_RE.test(payload)) return { token: null, reason: 'MALFORMED' };
  const token = await getDb().get('SELECT * FROM qr_tokens WHERE token_hash = ?', [qrTokenHash(payload.slice(PREFIX.length))]);
  if (!token) return { token: null, reason: 'UNKNOWN' };
  if (token.revoked_at) return { token, reason: 'REVOKED' };
  if (token.expires_at && token.expires_at <= now.toISOString()) return { token, reason: 'EXPIRED' };
  return { token, reason: null };
}

module.exports = { issue, ensure, render, resolve, liveToken, PREFIX };
