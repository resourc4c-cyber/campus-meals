'use strict';
const { getDb, getSystemDb, getDatabaseContext } = require('../db');
const config = require('../config/env');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { hashPassword, verifyPassword, DUMMY_HASH, randomToken, sha256,
  base32Encode, verifyTotp, encrypt, decrypt, randomCode } = require('../utils/crypto');
const { unauthorized, badRequest } = require('../utils/errors');
const audit = require('./audit');
const notifications = require('./notifications');

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
const twoFactorChallenges = new Map();
const CHALLENGE_MS = 5 * 60 * 1000;

// The only two ways a user is ever looked up. Fixed SQL: nothing is interpolated.
const USER_SELECT = `
    SELECT u.id, u.public_id, u.email, u.password_hash, u.full_name, u.phone, u.is_active,
           u.failed_logins, u.locked_until, r.name AS role,
           s.id AS student_id, s.status AS student_status, st.id AS staff_id, st.location AS staff_location
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN students s ON s.user_id = u.id
    LEFT JOIN staff st ON st.user_id = u.id`;
const USER_LOOKUP = {
  email: `${USER_SELECT} WHERE lower(u.email) = lower(?)`,
  id: `${USER_SELECT} WHERE u.id = ?`,
};

async function loadUser(by, param, database = getDb()) {
  const user = await database.get(USER_LOOKUP[by], [param]);
  if (!user) return null;
  const overrides = await database.all('SELECT permission FROM user_permissions WHERE user_id = ?', [user.id]);
  let permissions = overrides.map((row) => row.permission);
  const customRole = await database.get(`SELECT cr.permissions FROM users u JOIN custom_roles cr ON cr.id = u.custom_role_id WHERE u.id = ?`, [user.id]);
  if (customRole) permissions = [...new Set([...permissions, ...JSON.parse(customRole.permissions)])];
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

/** Create the session, its routing entry, the login stamp and the audit record as ONE atomic step. */
async function startSession(user, { ip, userAgent, now }) {
  const context = getDatabaseContext();
  const db = getDb();
  const token = randomToken(32);
  const expires = new Date(now.getTime() + config.sessionHours * 3600000).toISOString();
  await db.transaction(async () => {
    await db.run('INSERT INTO sessions (token_hash, user_id, ip, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)',
      [sha256(token), user.id, ip || null, (userAgent || '').slice(0, 200), expires]);
    await getSystemDb().run('INSERT INTO session_routes (token_hash, org_id) VALUES (?, ?)',
      [sha256(token), context?.platform ? null : context?.organization?.id || 'default']);
    await db.run('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?', [now.toISOString(), user.id]);
    await audit.log({ actor: user, action: 'LOGIN', entityType: 'user', entityId: user.id, ip });
  });
  return { token, expires, user: publicUser(user, context?.platform) };
}

async function login(email, password, { ip, userAgent, now }) {
  const db = getDb();
  const context = getDatabaseContext();
  const user = await loadUser('email', String(email).trim());
  const generic = unauthorized('Email or password is incorrect.');

  if (context?.organization && !context.organization.is_active) throw generic;
  if (!user) { verifyPassword(password, DUMMY_HASH); throw generic; }

  if (user.locked_until && user.locked_until > now.toISOString()) {
    throw unauthorized(`Too many failed attempts. Try again after ${new Date(user.locked_until).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}.`);
  }
  if (!verifyPassword(password, user.password_hash)) {
    const failed = user.failed_logins + 1;
    const lock = failed >= MAX_FAILED ? new Date(now.getTime() + LOCK_MINUTES * 60000).toISOString() : null;
    await db.transaction(async () => {
      await db.run('UPDATE users SET failed_logins = ?, locked_until = ? WHERE id = ?', [lock ? 0 : failed, lock, user.id]);
      await audit.log({ actor: null, action: 'LOGIN_FAILED', entityType: 'user', entityId: user.id, ip, newValues: { email: user.email } });
    });
    throw generic;
  }
  if (!user.is_active) throw unauthorized('This account has been deactivated. Contact the dining office.');
  if (context?.platform && user.role !== 'ADMIN') throw generic;
  if (user.role === 'STUDENT' && user.student_status === 'REJECTED') {
    throw unauthorized('Your registration was not approved. Contact the dining office.');
  }

  const totp = await db.get('SELECT enabled FROM totp_secrets WHERE user_id = ?', [user.id]);
  if (totp?.enabled) {
    const challenge = randomToken(32);
    twoFactorChallenges.set(challenge, { userId: user.id, ip, userAgent: (userAgent || '').slice(0, 200), expiresAt: Date.now() + CHALLENGE_MS });
    return { token: null, twoFactorRequired: true, challenge, user: publicUser(user, context?.platform) };
  }
  return startSession(user, { ip, userAgent, now });
}

async function verifyTwoFactor(challenge, code, { ip, userAgent, now }) {
  const pending = twoFactorChallenges.get(challenge);
  if (!pending || pending.expiresAt <= Date.now()) {
    if (pending) twoFactorChallenges.delete(challenge);
    throw unauthorized('The two-factor challenge expired. Sign in again.');
  }
  const db = getDb();
  const user = await loadUser('id', pending.userId, db);
  if (!user || !user.is_active) throw unauthorized('This account is not available.');
  const totp = await db.get('SELECT secret_enc, recovery_codes FROM totp_secrets WHERE user_id = ? AND enabled', [user.id]);
  if (!totp) throw unauthorized('Two-factor authentication is not enabled.');
  const secret = decrypt(totp.secret_enc);
  let valid = verifyTotp(secret, code, now);
  if (!valid) {
    let recovery = [];
    try { recovery = JSON.parse(totp.recovery_codes); } catch { recovery = []; }
    const normalized = String(code).toUpperCase();
    if (recovery.includes(normalized)) {
      const remaining = recovery.filter((value) => value !== normalized);
      // Compare-and-set on the stored list so one recovery code can only ever be spent once.
      const spent = await db.run('UPDATE totp_secrets SET recovery_codes = ? WHERE user_id = ? AND recovery_codes = ?',
        [JSON.stringify(remaining), user.id, totp.recovery_codes]);
      if (spent.rowCount) {
        valid = true;
        await audit.log({ actor: user, action: 'TWO_FACTOR_RECOVERY_USED', entityType: 'user', entityId: user.id, ip });
      }
    }
  }
  if (!valid) throw unauthorized('The two-factor code is incorrect.');
  twoFactorChallenges.delete(challenge);
  return startSession(user, { ip, userAgent: pending.userAgent || userAgent, now });
}

function accountDb() {
  return getDatabaseContext()?.platform ? getSystemDb() : getDb();
}

async function setupTwoFactor(actor) {
  const context = getDatabaseContext();
  const db = accountDb();
  const userId = actor.platform_user_id || actor.id;
  const user = await loadUser('id', userId, db);
  if (!user) throw badRequest('Account not found.');
  if (user.role !== 'ADMIN' && user.role !== 'STAFF') throw badRequest('Two-factor authentication is available for staff and administrators.');
  const secret = base32Encode(crypto.randomBytes(20));
  await db.transaction(async () => {
    await db.run('DELETE FROM totp_secrets WHERE user_id = ?', [userId]);
    await db.run('INSERT INTO totp_secrets (user_id, secret_enc, enabled) VALUES (?, ?, FALSE)', [userId, encrypt(secret)]);
  });
  const issuer = context?.organization?.name || 'Campus Meals';
  const otpauth = `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(user.email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&digits=6&period=30`;
  const qr = await QRCode.toDataURL(otpauth, { width: 240, margin: 1 });
  await audit.log({ actor, action: 'TWO_FACTOR_SETUP_STARTED', entityType: 'user', entityId: userId, ip: null });
  return { secret, otpauth, qr };
}

async function enableTwoFactor(actor, code, { ip, now }) {
  const db = accountDb();
  const userId = actor.platform_user_id || actor.id;
  const row = await db.get('SELECT secret_enc FROM totp_secrets WHERE user_id = ? AND NOT enabled', [userId]);
  if (!row) throw badRequest('Set up two-factor authentication first.');
  const secret = decrypt(row.secret_enc);
  if (!verifyTotp(secret, code, now)) throw badRequest('The two-factor code is incorrect.');
  const recoveryCodes = Array.from({ length: 8 }, () => randomCode(8));
  await db.transaction(async () => {
    await db.run('UPDATE totp_secrets SET enabled = TRUE, recovery_codes = ?, enabled_at = ? WHERE user_id = ?',
      [JSON.stringify(recoveryCodes), now.toISOString(), userId]);
    await audit.log({ actor, action: 'TWO_FACTOR_ENABLED', entityType: 'user', entityId: userId, ip });
  });
  return { recovery_codes: recoveryCodes };
}

async function disableTwoFactor(actor, code, { ip, now }) {
  const db = accountDb();
  const userId = actor.platform_user_id || actor.id;
  const row = await db.get('SELECT secret_enc FROM totp_secrets WHERE user_id = ? AND enabled', [userId]);
  if (!row) throw badRequest('Two-factor authentication is already disabled.');
  const secret = decrypt(row.secret_enc);
  if (!verifyTotp(secret, code, now)) throw badRequest('The two-factor code is incorrect.');
  await db.transaction(async () => {
    await db.run('DELETE FROM totp_secrets WHERE user_id = ?', [userId]);
    await audit.log({ actor, action: 'TWO_FACTOR_DISABLED', entityType: 'user', entityId: userId, ip });
  });
  return { ok: true };
}

async function twoFactorStatus(actor) {
  const userId = actor.platform_user_id || actor.id;
  const row = await accountDb().get('SELECT enabled, enabled_at FROM totp_secrets WHERE user_id = ?', [userId]);
  return { enabled: !!row?.enabled, enabled_at: row?.enabled_at || null };
}

async function requestPasswordReset(email, organizationSlug, { ip, now }) {
  const db = accountDb();
  const user = await db.get('SELECT id, email, full_name, is_active FROM users WHERE lower(email) = lower(?)', [String(email).trim()]);
  if (user?.is_active) {
    const token = randomToken(32);
    const expires = new Date(now.getTime() + 30 * 60 * 1000).toISOString();
    await db.transaction(async () => {
      await db.run('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL', [now.toISOString(), user.id]);
      await db.run('INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)', [sha256(token), user.id, expires]);
      await audit.log({ actor: null, action: 'PASSWORD_RESET_REQUESTED', entityType: 'user', entityId: user.id, ip,
        newValues: { organization_slug: organizationSlug || null } });
    });
    if (config.isTest) return { ok: true, reset_token: token };
    if (config.notifyMode === 'live' && notifications.providers.EMAIL.configured()) {
      const params = new URLSearchParams({ token, organization_slug: organizationSlug || '' });
      const resetUrl = `${config.appUrl.replace(/\/$/, '')}/reset-password?${params}`;
      try {
        await notifications.sendEmail(
          user.email,
          'Campus Meals - Password reset',
          `Reset your Campus Meals password using this link (valid for 30 minutes):\n${resetUrl}\n\nIf you did not request this, ignore this email.`,
        );
      } catch {
        await audit.log({ actor: null, action: 'PASSWORD_RESET_EMAIL_FAILED', entityType: 'user', entityId: user.id, ip,
          newValues: { reason: 'SMTP delivery failed' } });
      }
    }
  }
  return { ok: true };
}

async function resetPassword(token, newPassword, { ip, now }) {
  const db = getDb();
  const passwordHash = hashPassword(newPassword);
  const invalid = () => badRequest('This password reset link is invalid or has expired.');
  await db.transaction(async () => {
    // Claim the token first: of two simultaneous uses, only one UPDATE matches a row.
    const claimed = await db.get(`UPDATE password_reset_tokens SET used_at = ?
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? RETURNING id, user_id`, [now.toISOString(), sha256(token), now.toISOString()]);
    if (!claimed) throw invalid();
    await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [passwordHash, now.toISOString(), claimed.user_id]);
    await db.run('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL', [now.toISOString(), claimed.user_id]);
    await db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now.toISOString(), claimed.user_id]);
    await audit.log({ actor: null, action: 'PASSWORD_RESET_COMPLETED', entityType: 'user', entityId: claimed.user_id, ip });
  });
  return { ok: true };
}

async function userFromSession(token, now) {
  if (!token || typeof token !== 'string' || token.length > 100) return null;
  const platform = getDatabaseContext()?.platform;
  const db = platform ? getSystemDb() : getDb();
  const session = await db.get('SELECT id, user_id, expires_at, revoked_at, last_seen_at FROM sessions WHERE token_hash = ?', [sha256(token)]);
  if (!session || session.revoked_at || session.expires_at <= now.toISOString()) return null;
  const user = await loadUser('id', session.user_id, db);
  if (!user || !user.is_active) return null;
  if (platform && getDatabaseContext()?.organization) {
    const tenantDb = getDb();
    let link = await tenantDb.get('SELECT tenant_user_id FROM platform_admin_links WHERE platform_user_id = ?', [user.id]);
    if (!link) {
      await tenantDb.transaction(async () => {
        // Two first requests from the same platform admin must not create two shadow users.
        await tenantDb.run('SELECT pg_advisory_xact_lock(hashtext(?))', [`platform-link:${tenantDb.schema}:${user.id}`]);
        const again = await tenantDb.get('SELECT tenant_user_id FROM platform_admin_links WHERE platform_user_id = ?', [user.id]);
        if (again) return;
        const shadowEmail = `platform-${randomToken(12)}@platform.invalid`;
        const created = await tenantDb.get(`INSERT INTO users (public_id, email, password_hash, role_id, full_name)
          VALUES (?, ?, ?, 1, ?) RETURNING id`, [`PLATFORM-${user.public_id}`, shadowEmail, DUMMY_HASH, user.full_name]);
        await tenantDb.run('INSERT INTO platform_admin_links (platform_user_id, tenant_user_id) VALUES (?, ?)', [user.id, created.id]);
      });
      link = await tenantDb.get('SELECT tenant_user_id FROM platform_admin_links WHERE platform_user_id = ?', [user.id]);
    }
    const tenantUser = await loadUser('id', link.tenant_user_id, tenantDb);
    if (!tenantUser) return null;
    if (now - new Date(session.last_seen_at) > 60000) {
      await db.run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', [now.toISOString(), session.id]);
    }
    return { ...publicUser(tenantUser, true), session_id: session.id, platform_user_id: user.id };
  }
  // Touch at most once a minute to keep writes low.
  if (now - new Date(session.last_seen_at) > 60000) {
    await db.run('UPDATE sessions SET last_seen_at = ? WHERE id = ?', [now.toISOString(), session.id]);
  }
  return { ...publicUser(user), session_id: session.id };
}

async function logout(token, now) {
  if (!token) return;
  const db = accountDb();
  await db.transaction(async () => {
    await db.run('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL', [now.toISOString(), sha256(token)]);
    await getSystemDb().run('DELETE FROM session_routes WHERE token_hash = ?', [sha256(token)]);
  });
}

async function revokeAllSessions(userId, now) {
  await accountDb().run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [now.toISOString(), userId]);
}

async function changePassword(actor, currentPassword, newPassword, { ip, now }) {
  const db = accountDb();
  const userId = actor.platform_user_id || actor.id;
  const row = await db.get('SELECT password_hash FROM users WHERE id = ?', [userId]);
  if (!verifyPassword(currentPassword, row.password_hash)) throw badRequest('Current password is incorrect.');
  if (currentPassword === newPassword) throw badRequest('Choose a password you have not used here before.');
  const passwordHash = hashPassword(newPassword);
  await db.transaction(async () => {
    await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [passwordHash, now.toISOString(), userId]);
    // Sign out every other device.
    await db.run('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL', [now.toISOString(), userId, actor.session_id]);
    await audit.log({ actor, action: 'PASSWORD_CHANGED', entityType: 'user', entityId: userId, ip });
  });
}

module.exports = {
  login, verifyTwoFactor, setupTwoFactor, enableTwoFactor, disableTwoFactor, twoFactorStatus,
  requestPasswordReset, resetPassword,
  userFromSession, logout, revokeAllSessions, changePassword, publicUser,
};
