'use strict';
/**
 * One-off import of an existing SQLite installation into PostgreSQL.
 *
 *   npm run import:sqlite -- --data-dir data            DRY RUN: read the SQLite files, report what would be imported
 *   npm run import:sqlite -- --data-dir data --apply    import into the (empty) PostgreSQL schemas
 *
 * Guarantees:
 *   - The SQLite files are NEVER opened in place. Each database (.db plus its -wal/-shm) is copied to a
 *     private temporary folder and the copy is read, so the originals are not modified, checkpointed or
 *     deleted. The temporary copies are removed at the end (they are copies; nothing else is deleted).
 *   - The dry run does not connect to PostgreSQL at all.
 *   - --apply refuses to run unless the target schemas are empty, so it can never merge into or
 *     overwrite live data. There is no "force" option.
 *   - Everything is imported in ONE transaction, and row counts are compared with the source before it
 *     commits. Any difference rolls the whole import back.
 *   - Identity counters are advanced past the imported ids, so new rows continue the numbering.
 *
 * Stop the old (SQLite) app first so the -wal files are complete, and keep it stopped.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { quoteIdent } = require('./identifiers');

const MAIN_DB = 'campus-meals.db';
const BATCH = 250;

// Parents before children (foreign keys). `roles` is fixed reference data created by the migrations.
const TENANT_TABLES = ['custom_roles', 'users', 'user_permissions', 'password_reset_tokens', 'totp_secrets', 'sessions',
  'meal_plans', 'students', 'staff', 'payment_plans', 'subscriptions', 'payments', 'qr_tokens', 'meal_records',
  'scan_attempts', 'attendance', 'notifications', 'audit_logs', 'settings', 'platform_admin_links'];
const REGISTRY_TABLES = ['organizations', 'session_routes', 'platform_audit_logs'];
const UPSERT = { settings: '(key)', organizations: '(id)' }; // already seeded by the migrations

function parseArgs(argv) {
  const get = (name, fallback) => {
    const hit = argv.find((a) => a.startsWith(`${name}=`));
    if (hit) return hit.slice(name.length + 1);
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
  };
  return { dataDir: path.resolve(get('--data-dir', 'data')), apply: argv.includes('--apply') };
}

/** Copy a SQLite database with its WAL/SHM sidecars and open the COPY. The original is only read as bytes. */
function openCopy(source, tmpDir, label) {
  const copy = path.join(tmpDir, `${label}.db`);
  fs.copyFileSync(source, copy);
  for (const suffix of ['-wal', '-shm']) {
    if (fs.existsSync(source + suffix)) fs.copyFileSync(source + suffix, copy + suffix);
  }
  const db = new DatabaseSync(copy);
  db.exec('PRAGMA query_only = ON');
  return db;
}

const tableExists = (db, table) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
const sqliteColumns = (db, table) => db.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all().map((c) => c.name);
const countOf = (db, table) => db.prepare(`SELECT COUNT(*) AS c FROM ${quoteIdent(table)}`).get().c;

/** Plan: which SQLite files belong to which PostgreSQL schema. Reads only. */
function discover(dataDir, tmpDir) {
  const mainPath = path.join(dataDir, MAIN_DB);
  const platformPath = `${mainPath}.platform`;
  if (!fs.existsSync(mainPath)) throw new Error(`Cannot find ${MAIN_DB} in ${dataDir}. Use --data-dir to point at the old server/data folder.`);
  const plan = { warnings: [], units: [] };
  const defaultDb = openCopy(mainPath, tmpDir, 'default');
  plan.units.push({ kind: 'default', label: 'default organization', db: defaultDb, tables: TENANT_TABLES });
  if (fs.existsSync(platformPath)) {
    const platformDb = openCopy(platformPath, tmpDir, 'platform');
    plan.units.unshift({ kind: 'platform', label: 'platform registry', db: platformDb, tables: [...TENANT_TABLES, ...REGISTRY_TABLES] });
    const orgs = tableExists(platformDb, 'organizations')
      ? platformDb.prepare("SELECT id, slug, db_key FROM organizations WHERE id <> 'default' ORDER BY created_at, id").all() : [];
    const orgDir = path.join(dataDir, 'organizations');
    if (fs.existsSync(orgDir)) {
      const registered = new Set(orgs.map((o) => `${o.db_key}.db`));
      for (const name of fs.readdirSync(orgDir).filter((f) => f.endsWith('.db') && !registered.has(f))) {
        plan.warnings.push(`organizations/${name} is not registered in the platform registry (a leftover from a deleted organization?): it will NOT be imported and is left untouched.`);
      }
    }
    for (const org of orgs) {
      const file = path.join(dataDir, 'organizations', `${org.db_key}.db`);
      if (!fs.existsSync(file)) { plan.warnings.push(`Organization "${org.slug}" is registered but ${path.relative(dataDir, file)} is missing: it will NOT be imported.`); continue; }
      plan.units.push({ kind: 'organization', label: `organization "${org.slug}"`, org, db: openCopy(file, tmpDir, `org-${org.db_key}`), tables: TENANT_TABLES });
    }
  } else {
    plan.warnings.push(`No ${MAIN_DB}.platform file found: only the default organization will be imported.`);
  }
  return plan;
}

function summarise(unit) {
  return unit.tables.filter((t) => tableExists(unit.db, t)).map((t) => [t, countOf(unit.db, t)]);
}

async function importUnit(unit, handle, report) {
  const { all, run } = { all: (s, p) => handle.all(s, p), run: (s, p) => handle.run(s, p) };
  for (const table of unit.tables) {
    if (!tableExists(unit.db, table)) continue;
    const target = (await all(`SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?`, [table])).map((r) => r.column_name);
    const source = sqliteColumns(unit.db, table);
    const columns = source.filter((c) => target.includes(c));
    const skipped = source.filter((c) => !target.includes(c));
    if (skipped.length) report.warnings.push(`${unit.label}: ${table}: ignoring unknown columns ${skipped.join(', ')}`);
    const rows = unit.db.prepare(`SELECT ${columns.map(quoteIdent).join(', ')} FROM ${quoteIdent(table)}`).all();
    const list = columns.map(quoteIdent).join(', ');
    const conflict = UPSERT[table]
      ? ` ON CONFLICT ${UPSERT[table]} DO UPDATE SET ${columns.filter((c) => !UPSERT[table].includes(c)).map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`).join(', ')}`
      : '';
    for (let i = 0; i < rows.length; i += BATCH) {
      const chunk = rows.slice(i, i + BATCH);
      const values = [];
      const tuples = chunk.map((row) => `(${columns.map((c) => { values.push(row[c]); return `$${values.length}`; }).join(', ')})`);
      // $n placeholders are used directly here, so the statement goes straight to the driver.
      await handle._withClient((client) => client.query(`INSERT INTO ${quoteIdent(table)} (${list}) VALUES ${tuples.join(', ')}${conflict}`, values));
    }
    if (columns.includes('id') && (await handle.get('SELECT pg_get_serial_sequence(?, ?) AS seq', [table, 'id'])).seq) {
      await run(`SELECT setval(pg_get_serial_sequence(?, 'id'), COALESCE((SELECT MAX(id) FROM ${quoteIdent(table)}), 1), (SELECT MAX(id) IS NOT NULL FROM ${quoteIdent(table)}))`, [table]);
    }
    const imported = (await handle.get(`SELECT COUNT(*) AS c FROM ${quoteIdent(table)}`)).c;
    const expected = rows.length;
    // settings/organizations rows pre-exist, so the target may legitimately hold more than the source.
    const ok = UPSERT[table] ? imported >= expected : imported === expected;
    if (!ok) throw new Error(`Row count mismatch in ${unit.label} / ${table}: source ${expected}, PostgreSQL ${imported}. Nothing was imported.`);
    report.tables.push({ unit: unit.label, table, rows: expected });
  }
}

async function targetIsEmpty(handle, kind) {
  const r = await handle.get(`SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM students) AS students,
    (SELECT COUNT(*) FROM meal_plans) AS plans, (SELECT COUNT(*) FROM audit_logs) AS audit`);
  if (r.users || r.students || r.plans || r.audit) return false;
  if (kind === 'platform') {
    const p = await handle.get(`SELECT (SELECT COUNT(*) FROM organizations WHERE id <> 'default') AS orgs, (SELECT COUNT(*) FROM session_routes) AS routes,
      (SELECT COUNT(*) FROM platform_audit_logs) AS logs`);
    return !p.orgs && !p.routes && !p.logs;
  }
  return true;
}

/** @returns {Promise<{ dryRun: boolean, summary: Array, warnings: string[], tables?: Array }>} */
async function importFromDirectory({ dataDir, apply = false }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'campus-meals-import-'));
  const plan = { warnings: [] };
  try {
    Object.assign(plan, discover(dataDir, tmpDir));
    const summary = plan.units.map((u) => ({ unit: u.label, tables: summarise(u) }));
    if (!apply) return { dryRun: true, summary, warnings: plan.warnings };

    const dbm = require('./index');
    const { migrateSchema } = require('./migrate');
    await dbm.initDatabase(); // creates/updates the platform and default schemas (additive)
    const report = { dryRun: false, summary, warnings: [...plan.warnings], tables: [] };
    const registry = dbm.getSystemDb();
    await registry.transaction(async () => {
      for (const unit of plan.units) {
        const handle = unit.kind === 'platform' ? registry : unit.kind === 'default' ? dbm.getDefaultDb() : dbm.getOrganizationDb(unit.org);
        if (unit.kind === 'organization') await migrateSchema(handle, ['tenant']);
        if (!(await targetIsEmpty(handle, unit.kind))) {
          throw new Error(`The PostgreSQL schema "${handle.schema}" (${unit.label}) already contains data. The import only fills empty schemas, so nothing was imported.`);
        }
        await importUnit(unit, handle, report);
      }
    });
    return report;
  } finally {
    for (const unit of plan.units || []) { try { unit.db.close(); } catch { /* already closed */ } }
    fs.rmSync(tmpDir, { recursive: true, force: true }); // our own temporary copies only
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log(`Reading SQLite data from: ${args.dataDir} (copies only; the originals are not modified)`);
  const result = await importFromDirectory(args);
  for (const s of result.summary) {
    console.log(`\n${s.unit}`);
    for (const [table, count] of s.tables) if (count) console.log(`  ${table.padEnd(24)} ${count}`);
  }
  for (const w of result.warnings) console.log(`WARNING: ${w}`);
  if (result.dryRun) {
    console.log('\nDRY RUN: nothing was written. Run again with --apply to import into PostgreSQL (DATABASE_URL must be set; target schemas must be empty).');
  } else {
    console.log(`\nImported ${result.tables.reduce((n, t) => n + t.rows, 0)} rows; all counts verified before commit.`);
  }
}

if (require.main === module) {
  const { closeDb } = require('./index');
  const { describeConnectionError } = require('./connection');
  main()
    .catch((error) => {
      console.error(`Import failed: ${error.message}`);
      if (error.code) console.error(describeConnectionError(error));
      process.exitCode = 1;
    })
    .finally(() => closeDb());
}

module.exports = { importFromDirectory, parseArgs };
