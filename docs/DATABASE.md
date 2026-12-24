# Database

PostgreSQL, accessed with the asynchronous [`pg`](https://node-postgres.com) driver. There is no SQLite code in the running server. (SQLite is read only by the one-off [import tool](#importing-an-existing-sqlite-installation).)

## Application languages and roles

- **JavaScript** powers both sides of the application: React components and browser behavior in the client, and the Node.js/Express API, authentication, and business logic on the server. Vite builds the client.
- **JSX** is used in the React client to describe its UI alongside JavaScript.
- **SQL** defines PostgreSQL schemas and migrations and is used for database queries.
- **Python** runs the end-to-end browser test harness.
- **HTML and CSS** provide the web page structure and styling; Tailwind CSS is used for utility-based styling.

**One PostgreSQL database, one schema per organization.**

| Schema | Holds |
|---|---|
| `platform` | The registry (`organizations`, `session_routes`, `platform_audit_logs`) and the platform administrators' own users/sessions |
| `org_default` | The `default` organization |
| `org_<32 hex>` | Every other organization. The hex is the organization's random `db_key` UUID without dashes |

Schema names are built only from server-controlled values: a fixed word, or the registry's generated `db_key`. **They are never derived from an organization's slug, name or any request input.** Each name is validated against a strict pattern and double-quoted before it reaches SQL, and the registry has a `CHECK` that a `db_key` can only be `default` or a UUID. (`DB_SCHEMA_PREFIX` lets you host several environments in one database, for example `staging_platform`; it is operator configuration validated at startup.)

Each authenticated tenant session is resolved server-side (`session_routes`) to its original organization. Platform administrators can explicitly select a tenant for admin work; tenant admins cannot switch organizations by changing request headers or browser storage.

## How isolation is enforced

A `SchemaDb` handle is bound to one schema. Every statement it sends runs with that schema as the **only** entry on the connection's `search_path`, so an unqualified table name can only resolve inside it. Pooled connections are shared between organizations and re-bound whenever the schema changes (including after a rollback, which would otherwise silently revert the setting). The request's handle is carried in `AsyncLocalStorage`, exactly as the SQLite version carried a file handle.

This is **application-level** isolation, the same trust model as before (one process that opens every tenant's data). The database role the app uses can technically read any schema. If you need isolation that survives a bug in the application, give each organization its own database role and pool: that is a larger change and is not done here.

## Configuration

| Variable | Default | |
|---|---|---|
| `DATABASE_URL` | none (required) | `postgresql://USER:PASSWORD@HOST:PORT/DATABASE`. Percent-encode special characters in the password. Never printed or logged: startup and error messages show only `host:port/database` |
| `DATABASE_SSL` | `auto` | `auto`, `disable`, `require`, `verify-full`, `no-verify` (see below) |
| `DATABASE_SSL_CA` | empty | Provider CA certificate (PEM with `\n` escapes, or a file path) |
| `DB_POOL_MAX` | `10` | Pool size per app instance |
| `DB_CONNECT_TIMEOUT_MS` | `10000` | |
| `AUTO_MIGRATE` | `true` | Apply pending migrations at startup. `false`: start only if already migrated |
| `DB_SCHEMA_PREFIX` | empty | Optional schema-name prefix |
| `TEST_DATABASE_URL` | none | Scratch database for `npm test` only |

**TLS.** In `auto` mode a non-local host in production gets TLS **with certificate and host-name verification**; `localhost` and development use plain connections. An explicit `DATABASE_SSL`, or `?sslmode=` in the URL, overrides that. If the provider uses a private CA, put its certificate in `DATABASE_SSL_CA`. `no-verify` encrypts but does not authenticate the server; use it only if you must. Connection failures print a plain-language hint (wrong password, host not found, TLS not supported, certificate not trusted) without any credentials.

**Poolers.** Use a direct or *session-mode* connection. Transaction-mode poolers (for example PgBouncer in transaction mode, or Supabase's port 6543) reassign server connections between statements, which breaks the per-connection `search_path` the isolation relies on.

**Permissions.** The role in `DATABASE_URL` needs `CREATE` on the database (to create schemas) and full rights on the schemas it creates. It does not need superuser or any extension.

## Setup, migrations and deployment

```bash
# 1. Put DATABASE_URL in server/.env (or your host's secret store). Check you can connect and see what is applied (changes nothing):
npm run db:status

# 2. Create or upgrade the schemas (safe to repeat):
npm run migrate

# 3. First administrator on a fresh database (no demo data):
npm run create-platform-admin -- "Full Name" you@example.org      # prompts for the password
# ...then create organizations from the Platform administration screen.
# (Or: npm run create-admin -- "Full Name" you@example.org 'Passw0rd!' for an administrator in the default organization.)

npm start
```

**What `npm run migrate` does:** for the `platform` schema, the `org_default` schema and every organization registered in the platform registry, it runs `CREATE SCHEMA IF NOT EXISTS`, `CREATE TABLE/INDEX IF NOT EXISTS` for any versioned migration not yet recorded in that schema's `schema_migrations` table, and `INSERT … ON CONFLICT DO NOTHING` for the three fixed roles and the default settings. **It never drops, truncates or rewrites anything.** Each schema is migrated in one transaction under an advisory lock, so servers starting at the same time cannot apply a migration twice and a failure leaves the schema unchanged. Migration files are in `server/src/db/migrations/`.

**Startup.** With `AUTO_MIGRATE=true` the server runs the same repeatable migration before it listens. It never seeds demo data and never resets anything. With `AUTO_MIGRATE=false` it checks and refuses to start if the database is behind; run `npm run migrate` as a release step instead.

**Demo data** is created only by `npm run seed`, and only when you run it:

- it fills an **empty** default organization and refuses to touch one that already has users, students or meal plans;
- `npm run seed -- --reset --confirm=org_default` first empties *only* the default organization's schema (the command tells you which tables if you omit `--confirm`);
- it refuses to run when `NODE_ENV=production` (it creates accounts with publicly known passwords) unless `--allow-production` is also given.

The old SQLite seed deleted the database file on every run; that no longer exists.

**Render.** `render.yaml` sets `DATABASE_URL` as a dashboard secret (`sync: false`), starts with `npm start`, and does not seed. Use Render Postgres' *External* URL (TLS verified by default) or its *Internal* URL (private network; set `DATABASE_SSL=disable` if the connection reports that TLS is unsupported). Rotate the database password in the provider and update the secret if it was ever exposed.

## Importing an existing SQLite installation

```bash
# Stop the old app first, and keep it stopped. Then, from the project root:
npm run import:sqlite -- --data-dir server/data              # DRY RUN: reports row counts, writes nothing, needs no database
npm run import:sqlite -- --data-dir server/data --apply      # imports into PostgreSQL (DATABASE_URL set)
```

- The SQLite files are **never opened in place and never modified.** Each database, with its `-wal` and `-shm` files (where the most recent data usually lives), is copied to a temporary folder and the copy is read; the copies are deleted afterwards.
- `--apply` only fills **empty** schemas and aborts otherwise. There is no force option.
- The whole import is **one transaction**: row counts are compared with the source before it commits, and any error rolls back everything, including newly created organization schemas.
- Ids, timestamps, original e-mail capitalisation, JSON audit values and the audit history are preserved. Identity counters continue after the highest imported id.
- Database files in `organizations/` that the registry does not know about (leftovers from deleted organizations) and registered organizations whose file is missing are reported as warnings and skipped.

## Backups

`Platform administration → Backup` writes a consistent logical export of **one organization's schema** (every table, JSON, gzip) to `server/backups/` using a single repeatable-read snapshot. Old `.db` backups made by the SQLite version are still listed and downloadable and are never touched. These exports contain password hashes and personal data: protect them like the database itself. They are a convenience, not a disaster-recovery plan. Use your provider's automated backups / point-in-time recovery, or `pg_dump`, for that. Render's free filesystem is ephemeral, so exports written there do not survive a restart.

## Behaviour that was preserved on purpose

- **API output is unchanged.** Timestamps and dates remain ISO-8601 text (`2026-09-08T10:15:00.000Z`) with defaults generated by an `iso_now()` function; money stays whole-RWF integers. Boolean columns are real `BOOLEAN`s in PostgreSQL but are returned as `1`/`0` as before; `COUNT`/`SUM`/`ROUND` results are returned as JSON numbers.
- **Case-insensitive uniqueness and lookups** (emails, student numbers, payment references, custom role names, organization slugs) use unique indexes on `lower(column)` and `lower()` comparisons, so no extension such as `citext` is required. `LIKE` searches use `ILIKE`.
- **Ordering** of text columns now follows the database's collation instead of SQLite's byte order, so names with accents or mixed case may sort slightly differently.

## Transactions and concurrency

SQLite ran one statement at a time inside one process, which hid races. With PostgreSQL several requests really run together, so the code now says explicitly what it relies on:

- `db.transaction(fn)` runs `fn` on one connection. Service calls made inside it (audit log, notifications, QR issue…) join it automatically. A nested `transaction` is a savepoint. Deadlocks and serialization failures are retried up to 3 times.
- A transaction can span the platform registry and an organization. Creating an organization (schema, tables, default meal plans, first administrator, registry row, audit record) is **one** transaction: it either fully exists or leaves nothing behind. Login, logout, organization reset and (de)activation are atomic across both schemas the same way.
- Recording a payment locks the month's bill (`SELECT … FOR UPDATE`), so two simultaneous payments cannot exceed the balance; duplicate transaction references and repeated `Idempotency-Key`s are resolved by the unique indexes (the loser gets a 409 or the winner's result). A refund claims the payment with a guarded `UPDATE`, so it can only happen once. Meal scans lock the student's bill, and the unique index on `(student, date, meal)` is the final guard.
- Password-reset tokens and two-factor recovery codes are claimed with compare-and-set updates, so each can be spent once even if used twice at the same instant.
- E-mail/SMS are handed to the provider only after the transaction commits (and not at all if it rolls back).

## Entity relationships

```mermaid
erDiagram
  roles ||--o{ users : "has"
  organizations ||--o{ session_routes : "routes sessions"
  users ||--o| students : "student login"
  users ||--o| staff : "staff profile"
  users ||--o{ sessions : "signs in"
  meal_plans ||--o{ students : "subscribes to"
  payment_plans ||--o{ subscriptions : "bills"
  students ||--o{ subscriptions : "owes"
  subscriptions ||--o{ payments : "settled by"
  students ||--o{ qr_tokens : "carries"
  students ||--o{ meal_records : "eats"
  qr_tokens ||--o{ meal_records : "used for"
  students ||--o{ scan_attempts : "scanned"
  students ||--o{ attendance : "attends"
  users ||--o{ notifications : "receives"
  users ||--o{ audit_logs : "performs"
```

## Tables

| Table | Purpose | Key rules enforced by the database |
|---|---|---|
| `roles` | Tenant roles: ADMIN, STAFF, STUDENT; platform admins use ADMIN in the platform schema and are exposed as SUPER_ADMIN | name is one of the three |
| `users` | Every login (admin, staff, student). scrypt password hash, lockout counters | email unique, ignoring case (unique index on `lower(email)`) |
| `sessions` | Server-side sessions. Only a SHA-256 hash of the cookie token is stored | token hash unique; revocable; expiry |
| `staff` | Staff number, position, default scanner location | one per user |
| `meal_plans` | Plan types: Full board 30,000 RWF, Lunch only 18,000, Dinner only 15,000 | code unique; which meals are included |
| `students` | Profile, faculty, program, year, photo, emergency contact, status | student ID and email unique ignoring case; random `internal_id` unique |
| `payment_plans` | One row per month: due date + grace days | month unique (`YYYY-MM`) |
| `subscriptions` | A student's bill for a month: amount due, paid, refunded, status | one per student per month; `amount_paid <= amount_due` |
| `payments` | Every payment and refund | transaction reference unique ignoring case; idempotency key unique |
| `qr_tokens` | QR tokens stored as HMAC hash (lookup) + AES-GCM ciphertext (re-display). No personal data inside the code | at most one live token per student (partial unique index) |
| `meal_records` | Meals actually served | **one lunch and one dinner per student per day** (`UNIQUE(student_id, meal_date, meal_type)`) |
| `scan_attempts` | Every scan, approved or refused, with result code and message | — |
| `attendance` | Per student per day: present, lunch/dinner flags, first/last seen | one row per student per day |
| `notifications` | In-app, SMS and email messages with delivery status | `dedupe_key` unique, so a reminder can't be sent twice |
| `audit_logs` | Who did what, old/new values, reason, IP | append-only from the application |
| `settings` | Meal windows, grace days, reminder schedule, QR validity, scanner locations (JSON values) | key unique |
| `organizations` (`platform` schema) | Organization slug/name/status and generated database key | slug and database key unique |
| `session_routes` (`platform` schema) | Maps a hashed session token to its organization; null organization denotes platform admin | token hash primary key |
| `platform_audit_logs` (`platform` schema) | Organization creation/status and tenant reset events | reset history survives tenant reset |
| `platform_admin_links` (organization schema) | Non-login local identity for recording platform admin actions against tenant foreign keys | one link per platform administrator |

## Payment status rules

Computed in `server/src/services/payments.js` (`computeStatus`) and re-evaluated hourly and whenever balances are read:

- **PAID**: amount paid ≥ amount due
- **REFUNDED**: nothing left paid after a refund
- **OVERDUE**: today is after due date + grace days and it is not fully paid
- **PARTIALLY PAID**: something paid, not all, not yet overdue
- **UNPAID**: nothing paid, not yet overdue

## Meal scan decision order

`server/src/services/meals.js` → `scan()`. The first failing check decides the verdict:

1. Is the code a genuine, current Campus Meals code? → `INVALID_QR` / `QR_EXPIRED`
2. Is the student account ACTIVE? → `ACCOUNT_INACTIVE`
3. Is there an open payment plan and a bill for this month? → `PAYMENT_NOT_VALID`
4. Is the bill overdue? → `PAYMENT_OVERDUE`
5. Is the bill fully paid (or partially paid with the admin setting on)? → `PAYMENT_NOT_VALID`
6. Is a meal being served right now, and is it switched on? → `OUTSIDE_MEAL_TIME` / `MEAL_NOT_AVAILABLE`
7. Does the student's plan include this meal? → `NOT_IN_PLAN`
8. Already served this meal today? → `ALREADY_SERVED` (also enforced by the unique index, which wins even if two scanners hit the same code at the same instant)
9. Otherwise → `APPROVED`: meal record + attendance written in the same transaction.

The meal insert runs inside a savepoint. If the unique index rejects it because another scanner won the race, PostgreSQL would normally abort the whole transaction; the savepoint lets the scan roll back just that insert, answer `ALREADY_SERVED`, and still record the attempt.
