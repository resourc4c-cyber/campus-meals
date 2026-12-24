'use strict';
/**
 * Schema creation and migration for PostgreSQL.
 *
 *   npm run migrate            create/upgrade the platform, default and every registered organization schema
 *   npm run migrate -- --status  show what is applied (changes nothing)
 *
 * Everything here is additive and repeatable: CREATE SCHEMA / TABLE / INDEX ... IF NOT EXISTS and
 * INSERT ... ON CONFLICT DO NOTHING. It never drops, truncates, or rewrites existing data. Each
 * schema is migrated in one transaction guarded by an advisory lock, so two servers starting at
 * once cannot apply a migration twice, and a failure leaves the schema untouched.
 */
const fs = require('fs');
const path = require('path');
const config = require('../config/env');
const {
  getSystemDb, getDefaultDb, getOrganizationDb, closeDb, describeTarget,
} = require('./index');
const { quoteIdent } = require('./identifiers');
const { DEFAULT_SETTINGS, ROLES } = require('./defaults');
const { describeConnectionError, resolveSsl, parseDatabaseUrl } = require('./connection');

const LOCK_KEY = 7311424001; // arbitrary constant shared by every migrator of this app

const MIGRATIONS = {
  tenant: [{ version: 1, name: 'baseline', file: 'tenant/0001_baseline.sql' }],
  registry: [{ version: 1, name: 'registry', file: 'registry/0001_registry.sql' }],
};

const BOOTSTRAP_SQL = `
CREATE OR REPLACE FUNCTION iso_now() RETURNS text LANGUAGE sql VOLATILE AS $fn$
  SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
$fn$;
CREATE TABLE IF NOT EXISTS schema_migrations (
  component  TEXT NOT NULL,
  version    INTEGER NOT NULL,
  name       TEXT NOT NULL DEFAULT '',
  applied_at TEXT NOT NULL DEFAULT iso_now(),
  PRIMARY KEY (component, version)
);`;

function readMigration(entry) {
  return fs.readFileSync(path.join(__dirname, 'migrations', entry.file), 'utf8');
}

async function seedTenantReferenceData(db) {
  for (const [id, name, description] of ROLES) {
    await db.run('INSERT INTO roles (id, name, description) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [id, name, description]);
  }
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT DO NOTHING', [key, JSON.stringify(value)]);
  }
}

async function seedRegistryReferenceData(db) {
  await db.run(`INSERT INTO organizations (id, slug, name, db_key)
    VALUES ('default', 'default', 'University Dining Services', 'default') ON CONFLICT DO NOTHING`);
}

/**
 * Bring ONE schema up to date. `components` is ['tenant'] for an organization, or
 * ['tenant', 'registry'] for the platform schema. Joins the caller's transaction if there is one
 * (that is how organization creation makes "schema + admin + registry row" atomic).
 */
async function migrateSchema(db, components) {
  return db.transaction(async () => {
    await db.exec(`SELECT pg_advisory_xact_lock(${LOCK_KEY})`);
    await db.exec(`CREATE SCHEMA IF NOT EXISTS ${quoteIdent(db.schema)}`);
    await db.exec(BOOTSTRAP_SQL);
    const done = new Set((await db.all('SELECT component, version FROM schema_migrations'))
      .map((row) => `${row.component}:${row.version}`));
    const applied = [];
    for (const component of components) {
      for (const entry of MIGRATIONS[component]) {
        if (done.has(`${component}:${entry.version}`)) continue;
        await db.exec(readMigration(entry));
        await db.run('INSERT INTO schema_migrations (component, version, name) VALUES (?, ?, ?)', [component, entry.version, entry.name]);
        applied.push(`${component}:${entry.version}`);
      }
    }
    await seedTenantReferenceData(db);
    if (components.includes('registry')) await seedRegistryReferenceData(db);
    return { schema: db.schema, applied };
  });
}

/** Create/upgrade the platform schema, the default organization and every registered organization. */
async function migrateAll() {
  const results = [];
  const registry = getSystemDb();
  results.push(await migrateSchema(registry, ['tenant', 'registry']));
  results.push(await migrateSchema(getDefaultDb(), ['tenant']));
  const organizations = await registry.all("SELECT id, slug, db_key FROM organizations WHERE id <> 'default' ORDER BY created_at, id");
  for (const organization of organizations) {
    results.push(await migrateSchema(getOrganizationDb(organization), ['tenant']));
  }
  return results;
}

async function schemaState(db, components) {
  const exists = await db.get(`SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = ?) AS present`, [db.schema]);
  if (!exists.present) return { schema: db.schema, present: false, pending: components.flatMap((c) => MIGRATIONS[c].map((m) => `${c}:${m.version}`)) };
  const table = await db.get('SELECT to_regclass(?) AS name', ['schema_migrations']);
  const done = new Set(table.name
    ? (await db.all('SELECT component, version FROM schema_migrations')).map((r) => `${r.component}:${r.version}`)
    : []);
  const pending = components.flatMap((c) => MIGRATIONS[c].map((m) => `${c}:${m.version}`)).filter((key) => !done.has(key));
  return { schema: db.schema, present: true, applied: [...done].sort(), pending };
}

/** Read-only report of every schema. Never changes the database. */
async function status() {
  const registry = getSystemDb();
  const report = [await schemaState(registry, ['tenant', 'registry'])];
  report.push(await schemaState(getDefaultDb(), ['tenant']));
  const registryReady = report[0].present && !report[0].pending.includes('registry:1');
  if (registryReady) {
    const organizations = await registry.all("SELECT id, db_key FROM organizations WHERE id <> 'default' ORDER BY created_at, id");
    for (const organization of organizations) report.push(await schemaState(getOrganizationDb(organization), ['tenant']));
  }
  return report;
}

/** Used when AUTO_MIGRATE=false: refuse to start against a database that is behind. */
async function assertUpToDate() {
  const behind = (await status()).filter((s) => s.pending.length);
  if (behind.length) {
    const error = new Error('The database schema is not up to date. Run "npm run migrate" (or set AUTO_MIGRATE=true) and start the server again.');
    error.cmFriendly = true;
    throw error;
  }
}

async function main() {
  const statusOnly = process.argv.includes('--status');
  const target = parseDatabaseUrl(config.databaseUrl);
  const tls = resolveSsl(target) ? 'TLS on' : 'TLS off';
  console.log(`Database: ${describeTarget()} (${tls})`);
  if (statusOnly) {
    for (const s of await status()) {
      console.log(`  ${s.schema}: ${s.present ? (s.pending.length ? `PENDING ${s.pending.join(', ')}` : `up to date (${s.applied.join(', ')})`) : 'not created yet'}`);
    }
    return;
  }
  console.log('Applying pending migrations (additive only: nothing is dropped, truncated or rewritten)...');
  for (const r of await migrateAll()) {
    console.log(`  ${r.schema}: ${r.applied.length ? `applied ${r.applied.join(', ')}` : 'already up to date'}`);
  }
  console.log('Done.');
}

if (require.main === module) {
  main()
    .then(() => closeDb())
    .catch(async (error) => {
      console.error(`Migration failed: ${error.message}`);
      console.error(describeConnectionError(error));
      await closeDb().catch(() => {});
      process.exitCode = 1;
    });
}

module.exports = { migrateAll, migrateSchema, status, assertUpToDate, seedTenantReferenceData, MIGRATIONS, LOCK_KEY };
