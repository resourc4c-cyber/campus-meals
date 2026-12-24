# SQLite → PostgreSQL migration report

**Status:** the server code, scripts, tests and documentation are migrated. All 143 automated tests pass against
PostgreSQL 16 (a local scratch instance). **Not yet done: setup and connection verification against *your* PostgreSQL
database**, because no `DATABASE_URL` was available (see "Next safe step").

## What changed
- Runtime: `node:sqlite` replaced by the asynchronous `pg` driver; no SQLite code remains in the server (only the one-off
  importer reads SQLite). Every service, route, middleware, seed/admin script and the hourly job is async and awaited;
  async errors reach Express's error handler (`createRouter()` forwards rejected promises; unit-tested).
- Tenancy: one database, one schema per organization: `platform` (registry), `org_default`, `org_<32 hex>` derived only from the
  server-generated `db_key`, validated and quoted; never from slugs.
- Migrations: versioned, additive, repeatable, advisory-locked (`npm run migrate`, `npm run db:status`); also applied at startup
  unless `AUTO_MIGRATE=false`. Nothing seeds or resets at startup.
- SQL: identity columns, `lower()` unique indexes for case-insensitive data, `ON CONFLICT … RETURNING`, `BOOLEAN` (still served as 1/0),
  `iso_now()` timestamps (still ISO text), `ILIKE`, `COUNT … FILTER`, `$n` binding (adapter converts `?`/`@name`), `rowCount`.
- Concurrency/transactions: transactions span handles via AsyncLocalStorage, nested = savepoint, deadlock retry, row locks on bills,
  guarded refunds, compare-and-set for reset tokens/recovery codes, after-commit e-mail/SMS, atomic organization creation.
- Config: `DATABASE_URL`, TLS (`DATABASE_SSL`, `DATABASE_SSL_CA`), pool, `AUTO_MIGRATE`, `DB_SCHEMA_PREFIX`; `.env.example`, `render.yaml`, docs updated.
- New tools: `npm run import:sqlite` (dry-run by default; copies only), non-destructive `npm run seed` (guards below).

## Safety changes you should know about
- The old `seed.js` **deleted the SQLite database files**, and `render.yaml` ran it on every start. Both are gone. The new seed
  fills only an empty default organization; `--reset --confirm=<schema>` empties only that schema; it refuses production.
- Your SQLite files, backups and `.env` were not modified (sha256 of all 17 files verified before/after).
- Fixed an existing bug: `GET /api/auth/2fa/status` referenced an undefined variable and always failed.
- Backups: SQLite `VACUUM INTO` has no equivalent, so the in-app backup is now a per-organization logical export (`.json.gz`); old `.db` backups remain listed.
- `.env.example` contained a personal e-mail address; replaced with placeholders.

## Files
Modified: `server/src/{app,server}.js`, `config/env.js`, `middleware/index.js`, `routes/*` (admin, auth, helpers, me, platform, staff),
`services/*` (analytics, audit, auth, backups, customRoles, meals, notifications, organizations, payments, qr, settings, students, users),
`db/{index,seed,create-admin,create-platform-admin}.js`; `server/tests/{helpers,system.test}.js`; `package.json` (root + server);
`README.md`, `render.yaml`, `server/.env.example`, `.gitignore`, `.vscode/extensions.json`, `e2e/run_e2e.py`, `docs/DATABASE.md`, `docs/TESTING.md`.
Added: `server/src/db/{connection,defaults,identifiers,sql,migrate,import-sqlite}.js`, `server/src/db/migrations/**`,
`server/tests/{unit,postgres,import}.test.js`, `server/tests/fixtures/`, `docs/test-results/api-tests-postgres.txt`, this file.
Removed: `server/src/db/schema.sql` (the SQLite DDL; still in git history).

## Next safe step (needs you; do not paste secrets into chat)
1. Create an empty PostgreSQL database and a role that may `CREATE` schemas in it.
2. Put the connection URL in `server/.env` as `DATABASE_URL=...` (or in your host's secret store).
3. `npm run db:status`: connects and reports; changes nothing.
4. `npm run migrate`: creates the schemas (additive only).
5. Existing data: stop the old app, `npm run import:sqlite -- --data-dir server/data` (dry run), then add `--apply`.
   Otherwise `npm run create-platform-admin -- "Name" email` for a clean start.
6. `npm start`, sign in, and check the organizations and recent audit entries.

## Known limitations
- Isolation is enforced by the application (each handle's `search_path`), not by database privileges.
- Requires a direct/session-mode connection; transaction-mode poolers (PgBouncer transaction pooling) are not supported.
- The browser (Playwright) suite was not re-run. Text ordering now follows the database collation. The app has not been run against a hosted provider with TLS.
