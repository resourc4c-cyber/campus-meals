'use strict';
/**
 * Database access layer (PostgreSQL via `pg`, fully asynchronous).
 *
 * Tenancy: one PostgreSQL database, one SCHEMA per organization plus one for the platform
 * registry. A SchemaDb is a handle bound to one schema; every statement it sends runs with that
 * schema as the only entry on the connection's search_path. Which handle a request uses is
 * decided by organizationContext middleware and carried in AsyncLocalStorage, exactly as the
 * SQLite version carried a file handle.
 *
 * Transactions: db.transaction(fn) checks out ONE connection, runs BEGIN, runs fn, then COMMIT
 * (or ROLLBACK if fn throws). While fn runs, every handle (any schema) transparently uses that
 * same connection, so service code that calls other services (audit.log, notify, ...) stays
 * inside the caller's transaction. A transaction started inside another becomes a SAVEPOINT.
 * That matters here: unlike SQLite, PostgreSQL aborts the whole transaction on any statement
 * error, so "try this insert, fall back if it conflicts" needs a savepoint.
 */
const { AsyncLocalStorage } = require('async_hooks');
const config = require('../config/env');
const { getPool, closePool, describeTarget, describeConnectionError } = require('./connection');
const { translate } = require('./sql');
const ids = require('./identifiers');
const { DEFAULT_SETTINGS } = require('./defaults');

const databaseContext = new AsyncLocalStorage(); // { database, organization, platform }
const txContext = new AsyncLocalStorage();       // active transaction state

const RETRYABLE_CODES = new Set(['40001', '40P01']); // serialization failure, deadlock
const ISOLATION_LEVELS = new Set(['READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE']);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function activeTx() {
  const state = txContext.getStore();
  return state && !state.finished ? state : null;
}

const NETWORK_ERRORS = new Set(['ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'ECONNREFUSED', 'ECONNABORTED', 'ENOTFOUND', 'EAI_AGAIN']);

/**
 * True only when the CONNECTION itself is unusable: a network-level error, a PostgreSQL error in the
 * connection / shutdown / resource classes, or the driver reporting a dead socket. Ordinary
 * application errors (validation, constraint violations, bugs) leave the connection perfectly good
 * and must not make us throw it away.
 */
function isConnectionError(error) {
  const code = error && error.code;
  if (code && (/^(08|57P|53|58)/.test(String(code)) || NETWORK_ERRORS.has(code))) return true;
  return /Connection terminated|not queryable|connection error/i.test(String((error && error.message) || ''));
}

/** Roll back; resolves true if the connection is still healthy afterwards. */
async function rollbackQuietly(client) {
  client.cmSchema = null; // a rolled-back SET search_path reverts; force a re-bind next time
  try { await client.query('ROLLBACK'); return true; } catch { return false; }
}

class SchemaDb {
  constructor(schema) {
    this.schema = ids.assertSafeIdentifier(schema);
  }

  async _bind(client) {
    if (client.cmSchema !== this.schema) {
      await client.query(`SET search_path TO ${ids.quoteIdent(this.schema)}`);
      client.cmSchema = this.schema;
    }
  }

  async _withClient(work) {
    const tx = activeTx();
    if (tx) {
      await this._bind(tx.client);
      return work(tx.client);
    }
    const client = await getPool().connect();
    let failure;
    try {
      await this._bind(client);
      return await work(client);
    } catch (error) {
      if (isConnectionError(error)) failure = error;
      throw error;
    } finally {
      client.release(failure);
    }
  }

  /** Run SQL written with `?` or `@name` placeholders; returns the pg result. */
  query(sql, params) {
    const { text, values } = translate(sql, params);
    return this._withClient((client) => client.query(text, values));
  }

  /** First row, or undefined. */
  async get(sql, params) {
    return (await this.query(sql, params)).rows[0];
  }

  /** All rows. */
  async all(sql, params) {
    return (await this.query(sql, params)).rows;
  }

  /** Execute a statement; resolves to the pg result (`rowCount`, `rows` for RETURNING). */
  run(sql, params) {
    return this.query(sql, params);
  }

  /** Raw, unparameterised SQL (may hold several statements). Only for migrations and fixed DDL. */
  exec(sqlText) {
    return this._withClient((client) => client.query(sqlText));
  }

  /**
   * Run fn atomically. Joins an active transaction as a SAVEPOINT. Outermost transactions are
   * retried (up to 3 attempts) on deadlock / serialization failures.
   */
  async transaction(fn, options = {}) {
    const outer = activeTx();
    if (outer) return this._savepoint(outer, fn);
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this._outermost(fn, options);
      } catch (error) {
        if (attempt < 3 && error && RETRYABLE_CODES.has(error.code)) {
          await sleep(20 * attempt + Math.floor(Math.random() * 30));
          continue;
        }
        throw error;
      }
    }
  }

  async _outermost(fn, options) {
    const client = await getPool().connect();
    const state = { client, finished: false, afterCommit: [], savepoints: 0 };
    let failure;
    try {
      let begin = 'BEGIN';
      if (options.isolation) {
        if (!ISOLATION_LEVELS.has(options.isolation)) throw new Error('Unsupported isolation level.');
        begin += ` ISOLATION LEVEL ${options.isolation}`;
      }
      if (options.readOnly) begin += ' READ ONLY';
      await client.query(begin);
      let result;
      try {
        result = await txContext.run(state, fn);
      } catch (error) {
        if (!(await rollbackQuietly(client))) failure = error; // could not even roll back: discard the connection
        throw error;
      }
      try {
        await client.query('COMMIT');
      } catch (error) {
        if (!(await rollbackQuietly(client))) failure = error;
        throw error;
      }
      state.finished = true;
      for (const hook of state.afterCommit) {
        try { await hook(); } catch (error) { if (!config.isTest) console.error('[db] after-commit hook failed:', error.message); }
      }
      return result;
    } catch (error) {
      if (isConnectionError(error)) failure = error;
      throw error;
    } finally {
      state.finished = true;
      client.release(failure);
    }
  }

  async _savepoint(state, fn) {
    state.savepoints += 1;
    const name = `cm_sp_${state.savepoints}`;
    await state.client.query(`SAVEPOINT ${name}`);
    try {
      const result = await fn();
      await state.client.query(`RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (error) {
      state.client.cmSchema = null;
      try {
        await state.client.query(`ROLLBACK TO SAVEPOINT ${name}`);
        await state.client.query(`RELEASE SAVEPOINT ${name}`);
      } catch { /* the transaction itself is lost; the outer rollback will report it */ }
      throw error;
    }
  }
}

/**
 * Run fn after the current outermost transaction COMMITS (dropped if it rolls back).
 * Outside a transaction it runs on the next tick. Used for side effects such as sending email.
 */
function afterCommit(fn) {
  const tx = activeTx();
  if (tx) { tx.afterCommit.push(fn); return; }
  Promise.resolve().then(fn).catch((error) => {
    if (!config.isTest) console.error('[db] deferred task failed:', error.message);
  });
}

function inTransaction() {
  return Boolean(activeTx());
}

// ---- Handles and request context -------------------------------------------------------------
const handles = new Map();
function handleFor(schema) {
  if (!handles.has(schema)) handles.set(schema, new SchemaDb(schema));
  return handles.get(schema);
}

/** Platform registry handle (organizations, session routing, platform administrators). */
function getSystemDb() { return handleFor(ids.platformSchema()); }
/** Default organization handle. */
function getDefaultDb() { return handleFor(ids.organizationSchema(null)); }
/** Handle for an organization row ({ id, db_key }). The schema comes from db_key, never from the slug. */
function getOrganizationDb(organization) {
  if (!organization || organization.db_key === 'default') return getDefaultDb();
  return handleFor(ids.organizationSchema(organization));
}

function getDb() {
  return databaseContext.getStore()?.database || getDefaultDb();
}

function runWithDatabase(database, context, callback) {
  return databaseContext.run({ database, ...context }, callback);
}

function getDatabaseContext() {
  return databaseContext.getStore() || null;
}

/** Run fn inside a transaction on the current database. */
function tx(fn, options) {
  return getDb().transaction(fn, options);
}

async function closeDb() {
  handles.clear();
  await closePool();
}

/** Create/upgrade schemas as configured, or verify they are current when AUTO_MIGRATE=false. */
async function initDatabase() {
  const migrate = require('./migrate');
  try {
    if (config.autoMigrate) return await migrate.migrateAll();
    await migrate.assertUpToDate();
    return null;
  } catch (error) {
    if (error && error.code && !error.cmFriendly) error.message = `${error.message} (${describeConnectionError(error)})`;
    throw error;
  }
}

async function ping() {
  const row = await getSystemDb().get('SELECT 1 AS ok');
  return row && row.ok === 1;
}

module.exports = {
  SchemaDb, getDb, getSystemDb, getDefaultDb, getOrganizationDb, runWithDatabase, getDatabaseContext,
  closeDb, tx, afterCommit, inTransaction, initDatabase, ping, describeTarget, DEFAULT_SETTINGS,
};
