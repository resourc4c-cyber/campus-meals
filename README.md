# Campus Meals

A multi-organization web system for dining services. It handles organization-specific student registration, monthly meal payments, QR meal passes, meal scanning, attendance, reports and reminders. Each organization has its own PostgreSQL schema (isolated tables) and its own administrators; platform administrators manage every organization. Amounts are in Rwandan francs (RWF) and times use campus time (Africa/Kigali).

Students pay monthly and carry one QR code on their phone. At each lunch and dinner, cafeteria staff scan the code. The server checks the account, the payment, the meal time, the student's plan and whether the meal was already served, then shows a full-colour verdict in about a second.

**Status:** Core dining features are covered by the existing API and browser tests. Multi-organization administration includes platform-level organization management and audited organization resets.

| Admin dashboard | Meal scanner | Student phone |
|---|---|---|
| ![Dashboard](docs/screenshots/admin-dashboard.png) | ![Meal approved](docs/screenshots/scanner-approved.png) | ![Student home](docs/screenshots/student-phone-home.png) |

More screenshots are in [docs/screenshots](docs/screenshots). Full documentation: [database](docs/DATABASE.md), [API](docs/API.md), [test results](docs/TESTING.md).

---

## Quick start

You need **Node.js 22.13+ (LTS)** and a **PostgreSQL 13+ database** you can create schemas in (a local install, Docker, or a hosted one). Check Node with `node -v`.

```bash
cp server/.env.example server/.env      # then set DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/DATABASE in server/.env
npm install                             # installs the root helper (concurrently)
npm run setup                           # installs server + client, creates/updates the database schemas, builds the web app
npm run seed                            # OPTIONAL demo data (only fills an empty default organization)
npm start                               # → open http://localhost:4000
```

That's the production-style run: one server on port 4000 serving both the API and the app. The database schemas are created by `npm run migrate` (part of `setup`; the server also applies pending migrations when it starts). **Nothing seeds or resets data unless you run `npm run seed` yourself.** Details: [docs/DATABASE.md](docs/DATABASE.md).
Without demo data, create the first administrator with `npm run create-platform-admin` (see [Going to production](#going-to-production)). With the demo data, choose an organization on the sign-in page; the `default` organization contains the demo dining data.
Coming from the SQLite version? Import your existing data with `npm run import:sqlite` (see [docs/DATABASE.md](docs/DATABASE.md#importing-an-existing-sqlite-installation)); it never modifies your SQLite files.
The interface supports English and French. Use the language selector on the sign-in page or in the app header; your choice is saved on the device.

For development with hot reload:

```bash
npm run dev            # API on :4000 + web app on http://localhost:5173 (use this URL)
```

### Deploying to Render

1. Create a PostgreSQL database (for example **New → PostgreSQL** in Render; a free instance is time-limited, so choose a paid plan for real records).
2. Push this repository to GitHub, then in Render choose **New → Blueprint** and select the repository. Render reads `render.yaml` to build the web service.
3. In the service's **Environment** tab, set the **`DATABASE_URL`** secret to the database's connection string (never commit it). Use the *External* URL, or the *Internal* URL with `DATABASE_SSL=disable` if the connection reports that TLS is unsupported. See [TLS and poolers](docs/DATABASE.md#configuration).
4. Deploy. The server applies pending migrations as it starts, **never seeds demo data and never resets anything**, so redeploys and restarts keep your records. To load demo data once, run `npm run seed` from your own machine with `DATABASE_URL` pointing at that (empty) database; it refuses to touch a database that already has data.

Render generates `QR_SECRET` for the service. Keep it stable: changing it invalidates existing QR codes. The web service's own filesystem is ephemeral, so organization backup exports written there do not persist; rely on the database provider's backups.

To start the demo data over, run `npm run seed -- --reset --confirm=org_default`. It empties **only the default organization's schema** and reseeds it; other organizations are not touched. Without `--confirm` it only tells you what it would delete.

### Deploying the full app to Vercel

The repository includes Vercel configuration for the React frontend, serverless Express API, and a daily housekeeping cron. Import this GitHub repository into Vercel with the repository root as the project root; Vercel reads `vercel.json` for the build and routing configuration.

Set these project environment variables in Vercel (Production, and Preview only if previews should access a separate database):

| Variable | Required value |
|---|---|
| `DATABASE_URL` | PostgreSQL connection URL reachable from Vercel. Keep it private; do not commit it. |
| `QR_SECRET` | Stable random value of at least 32 characters. |
| `COOKIE_SECURE` | `true` |
| `NOTIFY_MODE` | `live` |
| `APP_URL` | The deployed Vercel URL, for example `https://your-project.vercel.app` |
| `CRON_SECRET` | A strong random secret used to authenticate the scheduled housekeeping function. |
| `DB_POOL_MAX` | `2` is a good starting value for serverless connection limits. |
| `SMTP_URL` or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Configure an email provider so password-reset links can be delivered. |

Use the database provider's externally reachable URL and ensure its network access rules allow Vercel connections. Vercel's Hobby plan supports daily cron jobs; the included schedule runs at 08:00 UTC. An hourly schedule requires a Vercel plan that supports hourly cron runs. Keep `QR_SECRET` unchanged between deployments so issued QR codes remain valid.

Vercel functions are short-lived and may run on separate instances: local filesystem backup exports are not durable there, and in-memory rate limits are per instance rather than shared globally. Use the PostgreSQL provider's backups for durable recovery; before public production use, put a shared rate-limit store or edge rate limiting in front of the API.

### Demo accounts

| Role | Email | Password |
|---|---|---|
| Platform administrator | `platform@campusmeals.test` | `Platform@2026` |
| Administrator | `admin@campusmeals.test` | `Admin@2026` |
| Cafeteria staff | `staff@campusmeals.test` (also `solange.m@…`, `emmanuel.n@…`) | `Staff@2026` |
| Student (paid, active) | `student@campusmeals.test` | `Student@2026` |

The sign-in page has one-tap buttons that fill these in. Every other seeded student signs in as `firstname.lastname@student.campusmeals.test` with password `Student@2026`. Useful ones for trying each situation:

| Student | Situation |
|---|---|
| Aline Uwase (`student@…`) | Full board, paid → meals approved |
| Eric Habimana | Lunch-only plan → refused at dinner ("Not in meal plan") |
| Claudine Uwimana | Dinner-only plan |
| Fabrice Hakizimana | Active but September overdue → "Payment overdue" |
| Kevin Ishimwe | October partially paid |
| Josiane Uwamahoro | Approved, never paid → not active yet, no QR code |
| Moses Byiringiro, Chantal Nyirahabimana | Registrations waiting for approval |
| Thierry Kwizera | Inactive |
| Alice Umuhoza | Suspended → QR revoked |

The seed creates 19 students over five faculties, four monthly plans (two months back, the current month and next month), about 50 payments including an advance payment, a refund and a bursary adjustment, around 45 days of meal history, some refused scans, and reminders.

Platform administrators sign in by selecting **Platform administration**. They can create organizations and their first administrator, activate or deactivate organizations, open an organization's full admin console, and reset one organization's operational records. Reset requires the organization slug and a reason; the platform audit record is retained. Organization administrators and staff only see their own organization's users and data. New student registration also requires selecting an organization.

### Trying the scanner

The scanner only approves meals **inside a serving window** (lunch 11:00–14:00, dinner 18:00–21:00, campus time). Outside those hours every scan says "Outside meal time". That is the correct behaviour, not a fault. To demo at another time, sign in as admin, go to **Settings → Meal times**, widen a window, and put it back afterwards.

1. Sign in as the student and open **My QR**. Or, as admin, open any active student and use their QR panel.
2. In another browser or private window, sign in as staff and open **Meal scanner**.
3. Choose one of these ways to scan:
   - **USB / Bluetooth scanner or keyboard:** keep the input box selected and scan. For a quick test without hardware, copy the student's payload (it starts `CMQR1:`) into the box and press Enter.
   - **Camera:** switch to Camera and point it at the code. Browsers only allow the camera on `localhost` or HTTPS.
4. Scan the same code again to see the "Already served" warning.

---

## Running in VS Code

1. **File → Open Folder…** and choose the `campus-meals` folder.
2. Open the terminal (**Terminal → New Terminal**) and run `npm install` then `npm run setup`.
3. Press **Ctrl+Shift+B** (Cmd+Shift+B on Mac). This runs the default build task, "Run (dev: API + web)", which starts both servers. Then open http://localhost:5173.
4. Run the tests with **Terminal → Run Task… → Run tests**, or `npm test`.
5. To debug the API, open the **Run and Debug** panel and choose **API server**. Breakpoints in `server/src` work. There is also a debug config for the tests, and one that launches Chrome against the web app.

The recommended extensions are Tailwind CSS IntelliSense and a PostgreSQL client (for browsing the database). VS Code offers them when you open the folder.

---

## Environment variables

Copy `server/.env.example` to `server/.env`. **`DATABASE_URL` is always required** (the app has no built-in database), and `QR_SECRET` must also be set for production. Everything else has a working default.

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `4000` | Port for the API (and the built app) |
| `DATABASE_URL` | none (required) | PostgreSQL connection URL, `postgresql://USER:PASSWORD@HOST:PORT/DATABASE`. Set it only in `server/.env` or your host's secret store; the app never prints it |
| `DATABASE_SSL`, `DATABASE_SSL_CA` | `auto`, empty | TLS to the database: verified TLS for remote hosts in production by default; see [docs/DATABASE.md](docs/DATABASE.md#configuration) |
| `DB_POOL_MAX`, `DB_CONNECT_TIMEOUT_MS` | `10`, `10000` | Connection pool size and connect timeout |
| `AUTO_MIGRATE` | `true` | Apply pending (additive, repeatable) migrations at startup; `false` requires `npm run migrate` first |
| `DB_SCHEMA_PREFIX` | empty | Optional prefix for schema names, to host several environments in one database |
| `TEST_DATABASE_URL` | none | A scratch database used only by `npm test` (never your real one) |
| `QR_SECRET` | dev value | Secret used to hash and encrypt QR tokens. At least 32 characters; required when `NODE_ENV=production`. Changing it invalidates every issued QR code; active students get a new code automatically the next time it is displayed. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `SESSION_HOURS` | `12` | How long a sign-in lasts |
| `COOKIE_SECURE` | `false` | Set `true` when served over HTTPS. Marks the cookie Secure and turns on HSTS and upgrade-insecure-requests |
| `NODE_ENV` | `development` | `production` enables strict checks and asset caching |
| `NOTIFY_MODE` | `mock` outside test/development, `live` in production | `mock` records SMS/email as "Sent (mock)" without sending and is refused in production. `live` is for when a provider is wired in (see below); password-reset tokens are never returned by the API |
| `SMTP_URL`, `SMS_API_KEY` | empty | Provider credentials for live mode |

If port 4000 is taken, set `PORT` in `server/.env`. For `npm run dev`, also set `VITE_API_PROXY=http://localhost:<port>` in the terminal so the web app can find the API.

---

## Features

**Roles.** Admin, cafeteria staff and student, each with their own navigation. Access is enforced on the server for every endpoint, not just hidden in the UI.

**Students.**
- Self-registration or admin registration, with the full profile: name, student ID, phone, email, gender, faculty, program, year, registration date, meal plan, photo and emergency contact.
- Each student gets a random internal ID.
- Status workflow: Pending → Approved → Active, plus Inactive, Suspended and Rejected. Deactivating, suspending or rejecting requires a reason.
- The student list supports search, filters and sorting.

**Payments.**
- Meal plan types, and monthly payment plans with a due date and grace days. Creating a month bills every eligible student automatically.
- Recording payments (cash, mobile money, bank transfer, card) validates the amount and blocks overpayment. Each transaction reference can only be used once, and double-clicks or retries can't create a second payment (idempotency key).
- Statuses are Paid, Partially paid, Unpaid, Overdue and Refunded, with balances and percentage paid.
- Refunds and adjustments (bursaries, discounts) need a reason.
- A student becomes active and receives their QR code automatically when their first month is fully paid.

**QR meal passes.**
- One random, hard-to-guess token per student, with no personal data in the code.
- The server stores only a hash (for lookup) and an encrypted copy (for re-display).
- Codes can be viewed, downloaded, printed as a wallet card, and shown full screen at the counter.
- Admins can regenerate a code, which kills the old one at once.
- Suspending or deactivating a student revokes their code. Codes expire after a configurable period.

**Meal scanner.** Works with a camera, a USB/Bluetooth scanner or the keyboard. The server checks, in order: the code, account status, payment, overdue, meal time, whether the student's plan includes this meal, and whether they were already served. Results:

| Colour | Verdicts |
|---|---|
| Green | Meal recorded |
| Orange | Already served, outside meal time, meal not available, not in plan |
| Red | Payment not valid, payment overdue, account not active, invalid QR, QR expired |

The student's photo and details are shown on every scan, along with sounds, a per-session history and live counts. Every attempt is logged. A database constraint guarantees one lunch and one dinner per student per day, even if two scanners hit the same code at once.

**Attendance** is recorded automatically on each approved meal. You can view any day (present/absent, which meals, first seen) or a date range with per-student attendance rates.

**Dashboard.**
- Counts: registered, active, paid, unpaid, overdue and pending students; revenue collected and outstanding; lunches and dinners today; meals this week and month; attendance rate.
- Charts: meals by day, payment status, attendance trend, revenue by month, students by faculty.
- Lists: who is eligible but hasn't eaten today, and the latest scans.

**Reports.** Payment, meal, attendance and monthly summary reports, each previewed on screen and exported as **PDF** or **CSV** (Excel-safe: formula injection is neutralised).

**Notifications.**
- Automatic reminders, run hourly and never duplicated:
  - before the due date;
  - when a payment becomes overdue, repeating every few days;
  - near month end when the next month isn't paid.
- Messages for registrations, approvals, payments and refunds.
- Admin broadcasts to all active students, unpaid students, one student, or all staff, over in-app, SMS and email.
- SMS and email run in mock mode until credentials are configured.

**Settings.** Meal windows (including switching a meal off), due day, grace days, partial-payment meal access, reminder schedule, meal-confirmation notifications, QR validity and scanner locations.

**Audit log.** Sign-ins, approvals, status changes, payments, refunds, adjustments, QR regeneration, every scan, and settings and user changes. Each entry records who, when, the IP, the reason, and before/after values.

**Security.**
- scrypt password hashing and server-side sessions in an httpOnly SameSite cookie; only a hash of the token is stored.
- Account lockout after repeated failures, and rate limiting on login, registration, scanning and the API overall.
- CSRF header check, and zod validation on every input.
- Strict Content-Security-Policy and security headers (helmet).
- Parameterised SQL only, and a size limit on photo uploads.
- Generic sign-in errors, so the system never reveals whether an email exists.

---

## Tech stack and why

| Layer | Choice |
|---|---|
| API | Node.js + Express 4, zod validation, helmet, express-rate-limit |
| Database | PostgreSQL via the asynchronous `pg` driver: one schema per organization plus a platform registry schema, versioned migrations, transactions |
| Web app | React 18 + Vite, Tailwind CSS, React Router, Chart.js, html5-qrcode, lucide icons |
| QR / PDF | `qrcode` (server-side PNG), `pdfkit` |
| Tests | Node's built-in test runner + Supertest; Playwright for the browser |

**Why PostgreSQL?** It lets several application instances share one durable database, handles genuinely concurrent payments and scans, and offers managed backups and point-in-time recovery. Each organization's records live in their own schema, so they stay separated while sharing one database to operate and back up. See [docs/DATABASE.md](docs/DATABASE.md) for the isolation model, what is and is not guaranteed, and how concurrency is handled.

---

## Project structure

```
campus-meals/
├── package.json              root scripts (setup, migrate, db:status, import:sqlite, dev, start, test, seed, create-admin, create-platform-admin)
├── server/
│   ├── .env.example
│   ├── src/
│   │   ├── server.js         starts the app + hourly reminder/status job
│   │   ├── app.js            Express app, security headers, serves client/dist
│   │   ├── config/env.js
│   │   ├── db/               pool + schema-bound handles, migrations/ (SQL), migrate.js, seed.js, import-sqlite.js
│   │   ├── middleware/       auth, roles, CSRF, validation, errors
│   │   ├── routes/           auth, platform, admin, staff, me (student)
│   │   ├── services/         business logic, including organizations and tenant lifecycle
│   │   └── utils/            time zone, crypto, CSV/PDF export
│   └── tests/                API test suite
├── client/
│   └── src/
│       ├── pages/            platform/, admin/, staff/, student/, auth/
│       ├── components/       UI kit, student form, payment modals
│       ├── layouts/          admin/staff sidebar shell, student shell
│       └── lib/              API client, auth, formatting, charts
├── e2e/run_e2e.py            Playwright browser test
└── docs/                     DATABASE.md, API.md, TESTING.md, test-results/
```

---

## Going to production

1. Provision PostgreSQL (with automated backups) and set `DATABASE_URL`, `NODE_ENV=production`, a real `QR_SECRET`, and `COOKIE_SECURE=true` in `server/.env` or your host's secret store.
2. Run `npm run install:all && npm run build`, then `npm run migrate` (or rely on `AUTO_MIGRATE`), then `npm start`. Keep it running with a process manager such as pm2 or systemd, behind HTTPS (for example nginx or Caddy). HTTPS is also what lets phone cameras work. With several instances, run `npm run migrate` once as a release step and set `AUTO_MIGRATE=false`.
3. **Don't seed a live system.** `npm run seed` is for demos, refuses to run in production without `--allow-production`, and creates accounts with publicly known passwords. For a clean production start, create a platform administrator:

   ```bash
   npm run create-platform-admin -- "Full Name" admin@your-organization.example
   ```

   The command prompts twice for a password without displaying it. Sign in with **Platform administration**, create each organization and its first administrator, then use that organization's console to create monthly plans and staff. `npm run create-admin` remains available for an administrator in the default organization.
4. Back up the **whole database** with your provider's backups / point-in-time recovery or `pg_dump`. All organizations (the `platform` schema and every `org_…` schema) must be restored together so organization metadata and sessions stay consistent. The in-app per-organization export is a convenience only.

## Troubleshooting

- **The server stops at startup with "DATABASE_URL is not set" or a database hint.** Set `DATABASE_URL` in `server/.env` (see `server/.env.example`). Startup messages show only `host:port/database` and a hint (wrong password, host not found, TLS not supported, certificate not trusted) and never the credentials. Run `npm run db:status` to test the connection without changing anything.
- **"TLS certificate verification failed" / "server does not support TLS".** Provide the provider's CA in `DATABASE_SSL_CA`, or set `DATABASE_SSL=disable` for a private-network database that does not offer TLS. `DATABASE_SSL=no-verify` encrypts without verifying and is a last resort.
- **"The database schema is not up to date."** You set `AUTO_MIGRATE=false`: run `npm run migrate`.
- **Everything looks right but organizations leak into each other or queries fail oddly behind a pooler.** Use a direct or session-mode connection, not a transaction-mode pooler (see [docs/DATABASE.md](docs/DATABASE.md#configuration)).
- **"Outside meal time" on every scan.** You're outside the serving windows. See "Trying the scanner" above.
- **Camera won't start.** Browsers only allow cameras on `localhost` or HTTPS, and the permission prompt must be accepted. The keyboard / USB input always works.
- **Port 4000 already in use.** Set `PORT` in `server/.env` (and `VITE_API_PROXY` for `npm run dev`).
- **Forgot the admin password.** Run `npm run create-admin -- "Name" another@email 'NewPassw0rd'` to create another admin, then reset the old account under Users & staff.

## Known limitations

- **SMS and email are mocked.** The provider hooks are in `server/src/services/notifications.js`: nodemailer for SMTP, or an SMS gateway such as Africa's Talking. With `NOTIFY_MODE=live` but no provider wired in, messages are marked Failed rather than silently dropped.
- **Payments are recorded by staff, not taken online.** There is no mobile-money API integration; the transaction reference is checked for uniqueness.
- **Single campus time zone** (Africa/Kigali).
- **The camera is untested in automation.** Headless browsers have no camera, so camera scanning was not covered by the automated tests. The same verification path is fully tested through the keyboard/USB input.
