# Campus Meals

A multi-organization web system for dining services. It handles organization-specific student registration, monthly meal payments, QR meal passes, meal scanning, attendance, reports and reminders. Each organization has a separate SQLite database and its own administrators; platform administrators manage every organization. Amounts are in Rwandan francs (RWF) and times use campus time (Africa/Kigali).

Students pay monthly and carry one QR code on their phone. At each lunch and dinner, cafeteria staff scan the code. The server checks the account, the payment, the meal time, the student's plan and whether the meal was already served, then shows a full-colour verdict in about a second.

**Status:** Core dining features are covered by the existing API and browser tests. Multi-organization administration includes platform-level organization management and audited organization resets.

| Admin dashboard | Meal scanner | Student phone |
|---|---|---|
| ![Dashboard](docs/screenshots/admin-dashboard.png) | ![Meal approved](docs/screenshots/scanner-approved.png) | ![Student home](docs/screenshots/student-phone-home.png) |

More screenshots are in [docs/screenshots](docs/screenshots). Full documentation: [database](docs/DATABASE.md), [API](docs/API.md), [test results](docs/TESTING.md).

---

## Quick start

You need **Node.js 22.13+ (LTS)**. Check with `node -v`.

```bash
npm install            # installs the root helper (concurrently)
npm run setup          # installs server + client, creates demo data, builds the web app
npm start              # → open http://localhost:4000
```

That's the production-style run: one server on port 4000 serving both the API and the app.
Choose an organization on the sign-in page. The seeded `default` organization contains the demo dining data.
Re-running setup resets the default demo organization; it does not reset other organizations.
The interface supports English and French. Use the language selector on the sign-in page or in the app header; your choice is saved on the device.

For development with hot reload:

```bash
npm run dev            # API on :4000 + web app on http://localhost:5173 (use this URL)
```

### Deploying to Render

1. Push this repository to GitHub, then in Render choose **New → Blueprint** and select the repository. Render reads `render.yaml` to build the app on its Free web-service plan.
2. This free setup is for demos only. Render free services have an ephemeral filesystem, spin down after 15 minutes without traffic, and do not provide Shell access. The start command reseeds demo data on every start so the demo accounts work; all changes made in the app are discarded on restart, spin-down, or redeploy. Do not use it for real student, payment, or attendance records.
3. Open the service's `onrender.com` URL and sign in with one of the [demo accounts](#demo-accounts). The first request after the service spins down can take about a minute to load.

Render generates `QR_SECRET` for the service. Keep it stable: changing it invalidates existing QR codes. For durable production data, use a paid persistent disk or migrate the database to a persistent database service before using real records.

To reset the default demo data at any time, run `npm run seed`. It recreates that organization's database; other tenant databases are not changed.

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

The recommended extensions are Tailwind CSS IntelliSense and SQLite Viewer (for opening `server/data/campus-meals.db`). VS Code offers them when you open the folder.

---

## Environment variables

Copy `server/.env.example` to `server/.env`. Every value has a working default for local use; **only `QR_SECRET` must be set for production**.

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `4000` | Port for the API (and the built app) |
| `DB_PATH` | `data/campus-meals.db` | Default organization's SQLite file, relative to `server/`; platform registry and organization database files are created beside it |
| `QR_SECRET` | dev value | Secret used to hash and encrypt QR tokens. At least 32 characters; required when `NODE_ENV=production`. Changing it invalidates every issued QR code; active students get a new code automatically the next time it is displayed. Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `SESSION_HOURS` | `12` | How long a sign-in lasts |
| `COOKIE_SECURE` | `false` | Set `true` when served over HTTPS. Marks the cookie Secure and turns on HSTS and upgrade-insecure-requests |
| `NODE_ENV` | `development` | `production` enables strict checks and asset caching |
| `NOTIFY_MODE` | `mock` | `mock` records SMS/email as "Sent (mock)" without sending. `live` is for when a provider is wired in (see below) |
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
| Database | SQLite via Node.js `node:sqlite` (WAL mode, foreign keys, transactions); separate file per organization |
| Web app | React 18 + Vite, Tailwind CSS, React Router, Chart.js, html5-qrcode, lucide icons |
| QR / PDF | `qrcode` (server-side PNG), `pdfkit` |
| Tests | Node's built-in test runner + Supertest; Playwright for the browser |

**Why SQLite?** It needs no database server, so setup is simple and each organization's records are isolated in its own file. This is a practical single-server deployment model when the data directory is on persistent storage. Back up the configured `DB_PATH`, its `.platform` registry file, and the sibling `organizations/` directory as one consistent set. For multiple application servers or high write concurrency, plan and test a migration to a client/server database rather than assuming a driver-only swap.

---

## Project structure

```
campus-meals/
├── package.json              root scripts (setup, dev, start, test, seed, create-admin, create-platform-admin)
├── server/
│   ├── .env.example
│   ├── src/
│   │   ├── server.js         starts the app + hourly reminder/status job
│   │   ├── app.js            Express app, security headers, serves client/dist
│   │   ├── config/env.js
│   │   ├── db/               schema.sql, connection + migration, seed.js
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

1. Set `NODE_ENV=production`, a real `QR_SECRET`, and `COOKIE_SECURE=true` in `server/.env`.
2. Run `npm run install:all && npm run build`, then `npm start`. Keep it running with a process manager such as pm2 or systemd, behind HTTPS (for example nginx or Caddy). HTTPS is also what lets phone cameras work.
3. **Don't run `npm run seed` on a live system.** It resets the default demo organization. For a clean production start, skip seeding and create a platform administrator:

   ```bash
   npm run create-platform-admin -- "Full Name" admin@your-organization.rw
   ```

   The command prompts twice for a password without displaying it. For example, use `"Eric NIRINGIYUMUKIZA" ericniring@gmail.com`. Sign in with **Platform administration**, create each organization and its first administrator, then use that organization's console to create monthly plans and staff. `npm run create-admin` remains available for an administrator in the default organization.
4. Back up the configured `DB_PATH`, its `.platform` registry database, and the `organizations/` directory together. Restoring only one tenant file can leave organization metadata or sessions inconsistent.

## Troubleshooting

- **`npm install` fails on `better-sqlite3` / `node-gyp`.** The database driver normally downloads a ready-made binary for your Node version. If it can't, it tries to compile and needs build tools. The usual fix is to use Node 20 or 22 LTS, delete `server/node_modules`, and run `npm run install:all` again. If it still fails:
  - Windows: install "Desktop development with C++" from the Visual Studio Build Tools.
  - Mac: run `xcode-select --install`.
  - Linux: `sudo apt install build-essential python3`.
- **"Outside meal time" on every scan.** You're outside the serving windows. See "Trying the scanner" above.
- **Camera won't start.** Browsers only allow cameras on `localhost` or HTTPS, and the permission prompt must be accepted. The keyboard / USB input always works.
- **Port 4000 already in use.** Set `PORT` in `server/.env` (and `VITE_API_PROXY` for `npm run dev`).
- **Forgot the admin password.** Run `npm run create-admin -- "Name" another@email 'NewPassw0rd'` to create another admin, then reset the old account under Users & staff.

## Known limitations

- **SMS and email are mocked.** The provider hooks are in `server/src/services/notifications.js`: nodemailer for SMTP, or an SMS gateway such as Africa's Talking. With `NOTIFY_MODE=live` but no provider wired in, messages are marked Failed rather than silently dropped.
- **Payments are recorded by staff, not taken online.** There is no mobile-money API integration; the transaction reference is checked for uniqueness.
- **Single campus time zone** (Africa/Kigali).
- **The camera is untested in automation.** Headless browsers have no camera, so camera scanning was not covered by the automated tests. The same verification path is fully tested through the keyboard/USB input.
