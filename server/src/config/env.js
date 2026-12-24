'use strict';
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

const isTest = process.env.NODE_ENV === 'test';
const isProd = process.env.NODE_ENV === 'production';

const DEV_QR_SECRET = 'dev-only-qr-secret-change-me-0123456789abcdef';

function intFromEnv(name, fallback, { min, max }) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be a whole number between ${min} and ${max}.`);
  }
  return value;
}

// Optional prefix for every PostgreSQL schema this app creates (for example "staging_").
// It is operator configuration, validated here; it is never taken from a request.
const schemaPrefix = process.env.DB_SCHEMA_PREFIX || '';
if (schemaPrefix && !/^[a-z][a-z0-9_]{0,24}$/.test(schemaPrefix)) {
  throw new Error('DB_SCHEMA_PREFIX may only contain lowercase letters, digits and underscores, must start with a letter and be at most 25 characters.');
}

const notifyMode = (process.env.NOTIFY_MODE || (isProd ? 'live' : 'mock')).toLowerCase();
if (!['mock', 'live'].includes(notifyMode)) {
  throw new Error('NOTIFY_MODE must be either "mock" or "live".');
}
if (isProd && notifyMode !== 'live') {
  throw new Error('NOTIFY_MODE=live is required in production.');
}

const config = {
  env: process.env.NODE_ENV || 'development',
  isTest,
  isProd,
  port: Number(process.env.PORT || 4000),

  // --- PostgreSQL ---------------------------------------------------------------------------
  // Automated tests use TEST_DATABASE_URL only, so a test run can never reach the real database.
  databaseUrl: (isTest ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL) || '',
  databaseSsl: (process.env.DATABASE_SSL || 'auto').toLowerCase(), // auto | disable | require | verify-full | no-verify
  databaseSslCa: process.env.DATABASE_SSL_CA || '',
  dbPoolMax: intFromEnv('DB_POOL_MAX', 10, { min: 2, max: 100 }),
  dbConnectTimeoutMs: intFromEnv('DB_CONNECT_TIMEOUT_MS', 10000, { min: 500, max: 120000 }),
  dbSchemaPrefix: schemaPrefix,
  // Apply pending (additive, idempotent) migrations when the server starts. Set to false to
  // require an explicit `npm run migrate` instead; the server then refuses to start if the
  // database is behind.
  autoMigrate: process.env.AUTO_MIGRATE !== 'false',
  backupDir: path.resolve(__dirname, '../../', process.env.BACKUP_DIR || 'backups'),

  qrSecret: process.env.QR_SECRET || DEV_QR_SECRET,
  sessionHours: Number(process.env.SESSION_HOURS || 12),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  notifyMode, // 'mock' | 'live'
  smtpUrl: process.env.SMTP_URL || '',
  smtpHost: process.env.SMTP_HOST || 'smtp.gmail.com',
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpSecure: process.env.SMTP_SECURE === 'true',
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  smtpFrom: process.env.SMTP_FROM || '',
  appUrl: process.env.APP_URL || `http://localhost:${process.env.PORT || 4000}`,
  smsApiKey: process.env.SMS_API_KEY || '',
  // Lets automated tests pretend it is lunch time. Never enabled outside NODE_ENV=test.
  allowClockOverride: isTest,
};

if (isProd && config.qrSecret === DEV_QR_SECRET) {
  throw new Error('QR_SECRET must be set to a long random value in production.');
}
if (config.qrSecret.length < 32) {
  throw new Error('QR_SECRET must be at least 32 characters.');
}

module.exports = config;
