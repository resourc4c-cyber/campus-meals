'use strict';
const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const { DatabaseSync } = require('node:sqlite');
const config = require('../config/env');

let defaultDb;
let systemDb;
const organizationDbs = new Map();
const databaseContext = new AsyncLocalStorage();

function attachCompatApi(database) {
  if (!database.transaction) {
    database.__txDepth = 0;
    database.transaction = function transaction(fn) {
      return (...args) => {
        if (database.__txDepth === 0) {
          database.exec('BEGIN');
          database.__txDepth = 1;
          try {
            const result = fn(...args);
            database.exec('COMMIT');
            return result;
          } catch (err) {
            database.exec('ROLLBACK');
            throw err;
          } finally {
            database.__txDepth = 0;
          }
        }

        const savepoint = `savepoint_tx_${database.__txDepth + 1}`;
        database.exec(`SAVEPOINT ${savepoint}`);
        database.__txDepth += 1;
        try {
          const result = fn(...args);
          database.exec(`RELEASE ${savepoint}`);
          database.__txDepth -= 1;
          return result;
        } catch (err) {
          database.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          database.exec(`RELEASE ${savepoint}`);
          database.__txDepth -= 1;
          throw err;
        }
      };
    };
  }
  return database;
}

const DEFAULT_SETTINGS = {
  institution_name: 'University Dining Services',
  academic_year: '2026/2027',
  timezone: 'Africa/Kigali',
  currency: 'RWF',
  meal_windows: {
    LUNCH: { start: '11:00', end: '14:00', enabled: true },
    DINNER: { start: '18:00', end: '21:00', enabled: true },
  },
  default_due_day: 5,
  default_grace_days: 5,
  allow_partial_payment_meals: false,
  reminder_days_before_due: [3, 1],
  overdue_reminder_interval_days: 3,
  meal_confirmation_notifications: true,
  qr_token_valid_days: 365,
  scanner_locations: ['Main Cafeteria', 'Annex Dining Hall'],
};

function migrate(database) {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  database.exec(schema);
  const userColumns = database.prepare('PRAGMA table_info(users)').all();
  if (!userColumns.some((column) => column.name === 'custom_role_id')) {
    database.exec('ALTER TABLE users ADD COLUMN custom_role_id INTEGER REFERENCES custom_roles(id)');
  }
  const insertRole = database.prepare('INSERT OR IGNORE INTO roles (id, name, description) VALUES (?, ?, ?)');
  insertRole.run(1, 'ADMIN', 'Full administrative access');
  insertRole.run(2, 'STAFF', 'Cafeteria staff: scan QR codes and serve meals');
  insertRole.run(3, 'STUDENT', 'Student / client self-service');
  const insertSetting = database.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insertSetting.run(k, JSON.stringify(v));
  database.prepare('INSERT OR IGNORE INTO schema_migrations (version) VALUES (1), (2)').run();
}

function openDatabase(filePath) {
  if (filePath !== ':memory:') fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const database = attachCompatApi(new DatabaseSync(filePath));
  database.exec('PRAGMA journal_mode = WAL');
  database.exec('PRAGMA foreign_keys = ON');
  database.exec('PRAGMA busy_timeout = 5000');
  migrate(database);
  return database;
}

function getDefaultDb() {
  if (!defaultDb) defaultDb = openDatabase(config.dbPath);
  return defaultDb;
}

function getSystemDb() {
  if (!systemDb) {
    systemDb = openDatabase(config.platformDbPath);
    systemDb.prepare(`INSERT OR IGNORE INTO organizations (id, slug, name, db_key)
      VALUES ('default', 'default', 'University Dining Services', 'default')`).run();
  }
  return systemDb;
}

function getOrganizationDb(organization) {
  if (!organization || organization.db_key === 'default') return getDefaultDb();
  if (!organizationDbs.has(organization.id)) {
    const filePath = config.dbPath === ':memory:'
      ? ':memory:'
      : path.join(config.organizationsDir, `${organization.db_key}.db`);
    organizationDbs.set(organization.id, openDatabase(filePath));
  }
  return organizationDbs.get(organization.id);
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

function closeDb() {
  if (defaultDb) { defaultDb.close(); defaultDb = undefined; }
  if (systemDb) { systemDb.close(); systemDb = undefined; }
  for (const database of organizationDbs.values()) database.close();
  organizationDbs.clear();
}

/** Run fn inside a transaction; rolls back automatically on throw. */
function tx(fn) {
  return getDb().transaction(fn)();
}

module.exports = {
  getDb, getSystemDb, getOrganizationDb, runWithDatabase, getDatabaseContext,
  closeDb, tx, DEFAULT_SETTINGS,
};
