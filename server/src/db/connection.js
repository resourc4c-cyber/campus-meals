'use strict';
/**
 * PostgreSQL connection pool (the `pg` package, fully asynchronous).
 *
 * - DATABASE_URL is read from the environment only. It is never logged: use describeTarget()
 *   for a credential-free "host:port/database" string.
 * - TLS is decided here, explicitly, instead of leaving it to libpq-style `sslmode` parsing.
 */
const { Pool, types } = require('pg');
const config = require('../config/env');

// ---- Result type parsing ---------------------------------------------------------------------
// Keep the JSON the API returns identical to what the SQLite version produced.
types.setTypeParser(20, (value) => Number(value));    // BIGINT: COUNT(*), SUM(int)
types.setTypeParser(1700, (value) => Number(value));  // NUMERIC: ROUND(...), SUM(numeric)
types.setTypeParser(16, (value) => (value === 't' ? 1 : 0)); // BOOLEAN columns were 0/1 integers

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '']);

class DatabaseConfigError extends Error {}

function parseDatabaseUrl(rawUrl) {
  if (!rawUrl) {
    throw new DatabaseConfigError(
      config.isTest
        ? 'TEST_DATABASE_URL is not set. Point it at a scratch PostgreSQL database (never the real one) to run the tests.'
        : 'DATABASE_URL is not set. Set it in the environment (or server/.env) to your PostgreSQL connection URL.',
    );
  }
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new DatabaseConfigError('DATABASE_URL is not a valid URL. Use postgresql://USER:PASSWORD@HOST:PORT/DATABASE and percent-encode special characters in the password.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new DatabaseConfigError('DATABASE_URL must start with postgresql:// or postgres://.');
  }
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) throw new DatabaseConfigError('DATABASE_URL must name a database, e.g. postgresql://user:pass@host:5432/campus_meals.');
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: url.port ? Number(url.port) : 5432,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    database,
    sslmode: (url.searchParams.get('sslmode') || '').toLowerCase(),
    applicationName: url.searchParams.get('application_name') || 'campus-meals',
  };
}

/**
 * Decide TLS settings. Returns `false` (plain) or a `pg` ssl object.
 *
 * Precedence: DATABASE_SSL (if not "auto") > sslmode in the URL > automatic (TLS with full
 * certificate verification for any non-local host in production, plain for local development).
 *   disable      no TLS
 *   require      TLS, certificate chain AND hostname verified (stricter than libpq's "require")
 *   verify-full  same as require
 *   no-verify    TLS, certificate NOT verified: an explicit opt-in for providers with self-signed chains
 */
function resolveSsl({ host, sslmode }, { mode = config.databaseSsl, ca = config.databaseSslCa, isProd = config.isProd } = {}) {
  const requested = mode !== 'auto' ? mode : sslmode;
  const verified = () => {
    const ssl = { rejectUnauthorized: true };
    if (ca) ssl.ca = ca.includes('BEGIN CERTIFICATE') ? ca.replace(/\\n/g, '\n') : require('fs').readFileSync(ca, 'utf8');
    return ssl;
  };
  switch (requested) {
    case 'disable':
      return false;
    case 'require':
    case 'verify-ca':
    case 'verify-full':
      return verified();
    case 'no-verify':
      return { rejectUnauthorized: false };
    case '':
    case 'auto':
    case 'prefer':
    case 'allow':
      return isProd && !LOCAL_HOSTS.has(host) ? verified() : false;
    default:
      throw new DatabaseConfigError('DATABASE_SSL must be one of: auto, disable, require, verify-full, no-verify.');
  }
}

function buildPoolConfig(rawUrl = config.databaseUrl, overrides = {}) {
  const target = parseDatabaseUrl(rawUrl);
  return {
    host: target.host,
    port: target.port,
    user: target.user,
    password: target.password,
    database: target.database,
    ssl: resolveSsl(target, overrides),
    application_name: target.applicationName,
    max: config.dbPoolMax,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: config.dbConnectTimeoutMs,
  };
}

/** "host:port/database", safe to print. */
function describeTarget(rawUrl = config.databaseUrl) {
  const t = parseDatabaseUrl(rawUrl);
  return `${t.host}:${t.port}/${t.database}`;
}

/** Turn a low-level connection error into an actionable message that never contains credentials. */
function describeConnectionError(error) {
  const code = error && error.code;
  const msg = String((error && error.message) || error);
  if (code === 'ECONNREFUSED') return 'Connection refused. Check the host and port in DATABASE_URL and that PostgreSQL is running.';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'The database host name could not be resolved. Check the host in DATABASE_URL.';
  if (code === 'ETIMEDOUT' || /timeout/i.test(msg)) return 'Timed out connecting to the database. Check the host, port and firewall / allow-list rules.';
  if (code === '28P01' || code === '28000') return 'Authentication failed. Check the user name and password in DATABASE_URL.';
  if (code === '3D000') return 'The database named in DATABASE_URL does not exist.';
  if (/does not support SSL/i.test(msg)) return 'The server does not support TLS. If this is a local or private-network database set DATABASE_SSL=disable.';
  if (/SELF_SIGNED|DEPTH_ZERO|UNABLE_TO_VERIFY|CERT_|certificate/i.test(`${code} ${msg}`)) {
    return 'TLS certificate verification failed. Provide the provider\'s CA certificate in DATABASE_SSL_CA, or (less secure) set DATABASE_SSL=no-verify.';
  }
  if (/SSL.*required|no pg_hba.conf entry.*no encryption/i.test(msg)) return 'The server requires TLS. Set DATABASE_SSL=require (or add ?sslmode=require to DATABASE_URL).';
  return `Database connection failed (${code || 'error'}).`;
}

let pool = null;

function getPool() {
  if (!pool) {
    pool = new Pool(buildPoolConfig());
    // An error on an idle client (for example the server restarting) must not crash the process.
    pool.on('error', (error) => {
      if (!config.isTest) console.error(`[db] idle client error: ${describeConnectionError(error)}`);
    });
  }
  return pool;
}

async function closePool() {
  if (pool) {
    const closing = pool;
    pool = null;
    await closing.end();
  }
}

module.exports = {
  getPool, closePool, parseDatabaseUrl, resolveSsl, buildPoolConfig, describeTarget, describeConnectionError,
  DatabaseConfigError,
};
