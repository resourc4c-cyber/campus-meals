'use strict';
const { getDb, getSystemDb, getDatabaseContext } = require('../db');
const config = require('../config/env');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { hashPassword, verifyPassword, DUMMY_HASH, randomToken, sha256,
  base32Encode, base32Decode, verifyTotp, encrypt, decrypt, randomCode } = require('../utils/crypto');
const { unauthorized, badRequest } = require('../utils/errors');
const audit = require('./audit');
const notifications = require('./notifications');

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const twoFactorChallenges = new Map();
const CHALLENGE_MS = 5 * 60 * 1000;

function loadUser(where, param, database = getDb()) {
  const user = database.prepare(`
    SELECT u.id, u.public_id, u.email, u.password_hash, u.full_name, u.phone, u.is_active,
           u.failed_logins, u.locked_until, r.name AS role,
           s.id AS student_id, s.status AS student_status, st.id AS staff_id, st.location AS staff_location
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN students s ON s.user_id = u.id
    LEFT JOIN staff st ON st.user_id = u.id
    WHERE ${where}`).get(param);
  if (!user) return null;
  let permissions = [];
  try {
    const overrideRows = database.prepare('SELECT permission FROM user_permissions WHERE user_id = ?').all(user.id);
    permissions = overrideRows.map((row) => row.permission);
  } catch { /* migration compatibility */ }
  try {
    const roleColumns = database.prepare('PRAGMA table_info(users)').all();
    if (roleColumns.some((column) => column.name === 'custom_role_id')) {
      const roleRow = database.prepare('SELECT custom_role_id FROM users WHERE id = ?').get(user.id);
      if (roleRow?.custom_role_id) {
        const customRole = database.prepare('SELECT permissions FROM custom_roles WHERE id = ?').get(roleRow.custom_role_id);
        if (customRole) {
          const rolePermissions = JSON.parse(customRole.permissions);
          permissions = [...new Set([...permissions, ...rolePermissions])];
        }
      }
    }
  } catch { /* migration compatibility */ }
  return { ...user, permissions };
}

function publicUser(u, platform = getDatabaseContext()?.platform) {
  return {
    id: u.id, public_id: u.public_id, email: u.email, full_name: u.full_name, phone: u.phone,
    role: platform ? 'SUPER_ADMIN' : u.role,
    student_id: u.student_id || null, student_status: u.student_status || null,
    staff_id: u.staff_id || null, staff_location: u.staff_location || null,
    permissions: u.permissions || [],
  };
}

function login(email, password, { ip, userAgent, now }) {
  const db = getDb();
  const context = getDatabaseContext();
  const user = loadUser('u.email = ?', String(email).trim());
  const generic = unauthorized('Email or password is incorrect.');

  if (context?.organization && !context.organization.is_active) throw generic;
  if (!user) { verifyPassword(password, DUMMY_HASH); throw generic; }

  if (user.locked_until && user.locked_until > now.toISOString()) {
    throw unauthorized(`Too many failed attempts. Try again after ${new Date(user.locked_until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`);
  }
  if (!verifyPassword(password, user.password_hash)) {
    const failed = user.failed_logins + 1;
    const lock = failed >= MAX_FAILED ? new Date(now.getTime() + LOCK_MINUTES * 60000).toISOString() : null;
    db.prepare('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?').run(lock ? 0 : failed, lock, user.id);
    audit.log({ actor: null, action: 'LOGIN_FAILED', entityType: 'user', entityId: user.id, ip, newValues: { email: user.email } });
    throw generic;
  }
  if (!user.is_active) throw unauthorized('This account has been deactivated. Contact the dining office.');
  if (context?.platform && user.role !== 'ADMIN') throw generic;
  if (user.role === 'STUDENT' && user.student_status === 'REJECTED') {
    throw unauthorized('Your registration was not approved. Contact the dining office.');
  }

  let totp = null;
  try { totp = db.prepare('SELECT enabled FROM totp_secrets WHERE user_id = ?').get(user.id); } catch { totp = null; }
  if (totp?.enabled) {
    const challenge = randomToken(32);
    twoFactorChallenges.set(challenge, { userId: user.id, ip, userAgent: (userAgent || '').slice(0, 200), expiresAt: Date.now() + CHALLENGE_MS });
    return { token: null, twoFactorRequired: true, challenge, user: publicUser(user, context?.platform) };
  }

  const token = randomToken(32);
  const expires = new Date(now.getTime() + config.sessionHours * 3600000).toISOString();
  db.prepare(`INSERT INTO sessions (token_hash, user_id, ip, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)`)
    .run(sha256(token), user.id, ip || null, (userAgent || '').slice(0, 200), expires);
  getSystemDb().prepare('INSERT INTO session_routes (token_hash, org_id) VALUES (?, ?)').run(
    sha256(token), context?.platform ? null : context?.organization?.id || 'default',
  );
  db.prepare(`UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?`).run(now.toISOString(), user.id);
  audit.log({ actor: user, action: 'LOGIN', entityType: 'user', entityId: user.id, ip });
  return { token, expires, user: publicUser(user, context?.platform) };
}

function createSessionForUser(user, ip, userAgent, now) {
  const context = getDatabaseContext();
  const db = getDb();
  const token = randomToken(32);
  const expires = new Date(now.getTime() + config.sessionHours * 3600000).toISOString();
  db.prepare(`INSERT INTO sessions (token_hash, user_id, ip, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)`)
    .run(sha256(token), user.id, ip || null, (userAgent || '').slice(0, 200), expires);
  getSystemDb().prepare('INSERT INTO session_routes (token_hash, org_id) VALUES (?, ?)').run(
    sha256(token), context?.platform ? null : context?.organization?.id || 'default',
  );
  db.prepare(`UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?`).run(now.toISOString(), user.id);
  audit.log({ actor: user, action: 'LOGIN', entityType: 'user', entityId: user.id, ip });
  return { token, expires, user: publicUser(user, context?.platform) };
}

function verifyTwoFactor(challenge, code, { ip, userAgent, now }) {
  const pending = twoFactorChallenges.get(challenge);
  if (!pending || pending.expiresAt <= Date.now()) {
    if (pending) twoFactorChallenges.delete(challenge);
    throw unauthorized('The two-factor challenge expired. Sign in again.');
  }
  const db = getDb();
  const user = loadUser('u.id = ?', pending.userId, db);
  if (!user || !user.is_active) throw unauthorized('This account is not available.');
  const totp = db.prepare('SELECT secret_enc, recovery_codes FROM totp_secrets WHERE user_id = ? AND enabled = 1').get(user.id);
  if (!totp) throw unauthorized('Two-factor authentication is not enabled.');
  const secret = decrypt(totp.secret_enc);
  let valid = verifyTotp(secret, code, now);
  if (!valid) {
    let recovery = [];
    try { recovery = JSON.parse(totp.recovery_codes); } catch { recovery = []; }
    const normalized = String(code).toUpperCase();
    if (recovery.includes(normalized)) {
      const remaining = recovery.filter((value) => value !== normalized);
      db.prepare('UPDATE totp_secrets SET recovery_codes = ? WHERE user_id = ?').run(JSON.stringify(remaining), user.id);
      valid = true;
      audit.log({ actor: user, action: 'TWO_FACTOR_RECOVERY_USED', entityType: 'user', entityId: user.id, ip });
    }
  }
  if (!valid) throw unauthorized('The two-factor code is incorrect.');
  twoFactorChallenges.delete(challenge);
  return createSessionForUser(user, ip, pending.userAgent || userAgent, now);
}

async function setupTwoFactor(actor, now) {
  const context = getDatabaseContext();
  const db = context?.platform ? getSystemDb() : getDb();
  const userId = actor.platform_user_id || actor.id;
  const user = loadUser('u.id = ?', userId, db);
  if (!user) throw badRequest('Account not found.');
  if (user.role !== 'ADMIN' && user.role !== 'STAFF') throw badRequest('Two-factor authentication is available for staff and administrators.');
  const secret = base32Encode(crypto.randomBytes(20));
  const pending = db.prepare(`SELECT id FROM totp_secrets WHERE user_id = ?`).get(userId);
  if (pending) db.prepare('DELETE FROM totp_secrets WHERE user_id = ?').run(userId);
  db.prepare(`INSERT INTO totp_secrets (user_id, secret_enc, enabled) VALUES (?, ?, 0)`)
    .run(userId, encrypt(secret));
  const issuer = context?.organization?.name || 'Campus Meals';
  const otpauth = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(user.email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=30`;
  const qr = await QRCode.toDataURL(otpauth, { width: 240, margin: 1 });
  audit.log({ actor, action: 'TWO_FACTOR_SETUP_STARTED', entityType: 'user', entityId: userId, ip: null });
  return { secret, otpauth, qr };
}

function enableTwoFactor(actor, code, { ip, now }) {
  const context = getDatabaseContext();
  const db = context?.platform ? getSystemDb() : getDb();
  const userId = actor.platform_user_id || actor.id;
  const row = db.prepare('SELECT secret_enc FROM totp_secrets WHERE user_id = ? AND enabled = 0').get(userId);
  if (!row) throw badRequest('Set up two-factor authentication first.');
  const secret = decrypt(row.secret_enc);
  if (!verifyTotp(secret, code, now)) throw badRequest('The two-factor code is incorrect.');
  const recoveryCodes = Array.from({ length: 8 }, () => randomCode(8));
  db.prepare('UPDATE totp_secrets SET enabled = 1, recovery_codes = ?, enabled_at = ? WHERE user_id = ?')
    .run(JSON.stringify(recoveryCodes), now.toISOString(), userId);
  audit.log({ actor, action: 'TWO_FACTOR_ENABLED', entityType: 'user', entityId: userId, ip });
  return { recovery_codes: recoveryCodes };
}

function disableTwoFactor(actor, code, { ip, now }) {
  const context = getDatabaseContext();
  const db = context?.platform ? getSystemDb() : getDb();
  const userId = actor.platform_user_id || actor.id;
  const row = db.prepare('SELECT secret_enc FROM totp_secrets WHERE user_id = ? AND enabled = 1').get(userId);
  if (!row) throw badRequest('Two-factor authentication is already disabled.');
  const secret = decrypt(row.secret_enc);
  if (!verifyTotp(secret, code, now)) throw badRequest('The two-factor code is incorrect.');
  db.prepare('DELETE FROM totp_secrets WHERE user_id = ?').run(userId);
  audit.log({ actor, action: 'TWO_FACTOR_DISABLED', entityType: 'user', entityId: userId, ip });
  return { ok: true };
}

function twoFactorStatus(actor) {
  const context = getDatabaseContext();
  const db = context?.platform ? getSystemDb() : getDb();
  const userId = actor.platform_user_id || actor.id;
  const row = db.prepare('SELECT enabled, enabled_at FROM totp_secrets WHERE user_id = ?').get(userId);
  return { enabled: !!row?.enabled, enabled_at: row?.enabled_at || null };
}

async function requestPasswordReset(email, organizationSlug, { ip, now }) {
  const context = getDatabaseContext();
  const db = context?.platform ? getSystemDb() : getDb();
  const user = db.prepare('SELECT id, email, full_name, is_active FROM users WHERE email = ? COLLATE NOCASE').get(String(email).trim());
  if (user?.is_active) {
    db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now.toISOString(), user.id);
    const token = randomToken(32);
    const expires = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
    db.prepare('INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .run(sha256(token), user.id, expires);
    audit.log({ actor: null, action: 'PASSWORD_RESET_REQUESTED', entityType: 'user', entityId: user.id, ip,
      newValues: { organization_slug: organizationSlug || null } });
    if (config.notifyMode === 'mock' || config.isTest) return { ok: true, reset_token: token };
    if (config.notifyMode === 'live' && notifications.providers.EMAIL.configured()) {
      const params = new URLSearchParams({ token, organization_slug: organizationSlug || '' });
      const resetUrl = `${config.appUrl.replace(/\/$/, '')}/reset-password?${params}`;
      try {
        await notifications.sendEmail(
          user.email,
          'Campus Meals - Password reset',
          `Reset your Campus Meals password using this link (valid for 30 minutes):\n${resetUrl}\n\nIf you did not request this, ignore this email.`,
        );
      } catch (error) {
        audit.log({ actor: null, action: 'PASSWORD_RESET_EMAIL_FAILED', entityType: 'user', entityId: user.id, ip,
          newValues: { reason: 'SMTP delivery failed' } });
      }
    }
  }
  return { ok: true };
}

function resetPassword(token, newPassword, { ip, now }) {
  const db = getDb();
  const row = db.prepare(`SELECT r.*, u.email FROM password_reset_tokens r JOIN users u ON u.id = r.user_id
    WHERE r.token_hash = ? AND r.used_at IS NULL`).get(sha256(token));
  if (!row || row.expires_at <= now.toISOString()) throw badRequest('This password reset link is invalid or has expired.');
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hashPassword(newPassword), now.toISOString(), row.user_id);
  db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(now.toISOString(), row.id);
  db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now.toISOString(), row.user_id);
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now.toISOString(), row.user_id);
  audit.log({ actor: null, action: 'PASSWORD_RESET_COMPLETED', entityType: 'user', entityId: row.user_id, ip });
  return { ok: true };
}

function userFromSession(token, now) {
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  const platform = getDatabaseContext()?.platform;
  const db = platform ? getSystemDb() : getDb();
  const session = db.prepare(`SELECT id, user_id, expires_at, revoked_at, last_seen_at FROM sessions WHERE token_hash = ?`).get(sha256(token));
  if (!session || session.revoked_at || session.expires_at <= now.toISOString()) return null;
  const user = loadUser('u.id = ?', session.user_id, db);
  if (!user || !user.is_active) return null;
  if (platform && getDatabaseContext()?.organization) {
    const tenantDb = getDb();
    let link = tenantDb.prepare('SELECT tenant_user_id FROM platform_admin_links WHERE platform_user_id = ?').get(user.id);
    if (!link) {
      tenantDb.transaction(() => {
        const shadowEmail = `platform-${randomToken(12)}@platform.invalid`;
        const result = tenantDb.prepare(`INSERT INTO users (public_id, email, password_hash, role_id, full_name)
          VALUES (?, ?, ?, 1, ?)`).run(`PLATFORM-${user.public_id}`, shadowEmail, DUMMY_HASH, user.full_name);
        tenantDb.prepare('INSERT OR IGNORE INTO platform_admin_links (platform_user_id, tenant_user_id) VALUES (?, ?)')
          .run(user.id, result.lastInsertRowid);
      })();
      link = tenantDb.prepare('SELECT tenant_user_id FROM platform_admin_links WHERE platform_user_id = ?').get(user.id);
    }
    const tenantUser = loadUser('u.id = ?', link.tenant_user_id, tenantDb);
    if (!tenantUser) return null;
    if (now - new Date(session.last_seen_at) > 60000) {
      db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(now.toISOString(), session.id);
    }
    return { ...publicUser(tenantUser, true), session_id: session.id, platform_user_id: user.id };
  }
  // Touch at most once a minute to keep writes low.
  if (now - new Date(session.last_seen_at) > 60000) {
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(now.toISOString(), session.id);
  }
  return { ...publicUser(user), session_id: session.id };
}

function logout(token, now) {
  if (!token) return;
  const db = getDatabaseContext()?.platform ? getSystemDb() : getDb();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').run(now.toISOString(), sha256(token));
  getSystemDb().prepare('DELETE FROM session_routes WHERE token_hash = ?').run(sha256(token));
}

function revokeAllSessions(userId, now) {
  const db = getDatabaseContext()?.platform ? getSystemDb() : getDb();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(now.toISOString(), userId);
}

function changePassword(actor, currentPassword, newPassword, { ip, now }) {
  const db = getDatabaseContext()?.platform ? getSystemDb() : getDb();
  const userId = actor.platform_user_id || actor.id;
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId);
  if (!verifyPassword(currentPassword, row.password_hash)) throw badRequest('Current password is incorrect.');
  if (currentPassword === newPassword) throw badRequest('Choose a password you have not used here before.');
  db.prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?`).run(hashPassword(newPassword), now.toISOString(), userId);
  // Sign out every other device.
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL').run(now.toISOString(), userId, actor.session_id);
  audit.log({ actor, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: userId, ip });
}

module.exports = {
  login, verifyTwoFactor, setupTwoFactor, enableTwoFactor, disableTwoFactor, twoFactorStatus,
  requestPasswordReset, resetPassword,
  userFromSession, logout, revokeAllSessions, changePassword, publicUser,
};
