'use strict';
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

const isTest = process.env.NODE_ENV === 'test';
const isProd = process.env.NODE_ENV === 'production';

const DEV_QR_SECRET = 'dev-only-qr-secret-change-me-0123456789abcdef';
const dbPath = isTest ? ':memory:' : path.resolve(__dirname, '../../', process.env.DB_PATH || 'data/campus-meals.db');

const config = {
  env: process.env.NODE_ENV || 'development',
  isTest,
  isProd,
  port: Number(process.env.PORT || 4000),
  dbPath,
  platformDbPath: dbPath === ':memory:' ? ':memory:' : `${dbPath}.platform`,
  organizationsDir: dbPath === ':memory:' ? ':memory:' : path.join(path.dirname(dbPath), 'organizations'),
  qrSecret: process.env.QR_SECRET || DEV_QR_SECRET,
  sessionHours: Number(process.env.SESSION_HOURS || 12),
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  notifyMode: process.env.NOTIFY_MODE || 'mock', // 'mock' | 'live'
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
