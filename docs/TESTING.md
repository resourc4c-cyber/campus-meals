# Test results

The API suite was rerun on 13 December 2026 after adding multi-organization support. The archived browser results below are from 27 September 2026 and predate the platform administration UI; they do not verify the new tenant workflows.

| Suite | Tool | Result |
|---|---|---|
| API / business rules | Node test runner + Supertest, in-memory database | **72 / 72 passed** |
| Browser end-to-end | Playwright + Chromium against the built app | **102 / 102 passed (historical baseline)** |

Historical raw results: [`test-results/api-tests.txt`](test-results/api-tests.txt) and [`test-results/e2e-results.json`](test-results/e2e-results.json).
The browser test script now includes organization-form input and the updated scan-success verdict checks. Those browser checks were not run for this change because the Python Playwright package is not installed in the current environment.

## How to run

```bash
npm test                      # API suite (about 20 seconds, after npm run install:all)

# Browser suite: needs Python 3 + Playwright, and a freshly seeded running server
pip install playwright && python -m playwright install chromium
npm run seed && npm run build && npm start      # terminal 1
npm run test:e2e                                 # terminal 2 (BASE_URL=http://localhost:4000 by default)
```

The API suite controls the clock through a test-only `X-Test-Now` header (ignored unless `NODE_ENV=test`), so it can walk through lunch, dinner, the next day, due dates and grace periods deterministically. The browser suite temporarily opens a serving window around the current time through the admin API and restores the original settings afterwards, so it can be run at any hour.

## API suite coverage

**Authentication & authorisation**

- ✅ admin, staff and invalid logins
- ✅ unauthenticated requests are rejected
- ✅ state-changing requests need the CSRF header
- ✅ role restrictions: staff cannot use admin APIs
- ✅ account locks after 5 failed attempts
- ✅ sessions expire server-side
- ✅ logout revokes the session server-side

**Registration and approval workflow**

- ✅ admin creates the September 2026 plan
- ✅ student self-registers and is PENDING; cannot pay or be scanned yet
- ✅ registration validation and duplicate protection
- ✅ admin approves: status APPROVED and the month is billed
- ✅ admin registers more students directly (approved with a temporary password)
- ✅ invalid status transitions are refused and deactivation needs a reason

**Payments**

- ✅ full payment → PAID, account ACTIVE, QR issued, student notified
- ✅ double-click protection: same Idempotency-Key returns the same payment
- ✅ duplicate transaction reference is rejected
- ✅ paying an already fully paid month is rejected
- ✅ partial payments, balances and percentage; overpayment refused
- ✅ input validation: non-cash needs reference, no negative / future / fractional amounts
- ✅ lunch-only student pays their own (lower) fee; partial student pays half
- ✅ amount-due change needs a reason, is audited, cannot go below what was paid
- ✅ refund recalculates the balance and status
- ✅ students cannot record or change payments

**QR codes**

- ✅ student sees own QR; payload contains no personal data
- ✅ student without an active account has no QR; students cannot read others' QR
- ✅ B and lunch-only QR fetched by admin

**Meal scanning**

- ✅ lunch at 12:15 is approved and recorded
- ✅ second lunch scan at 12:20 is rejected: already served
- ✅ five simultaneous scans of one code produce exactly one meal
- ✅ dinner the same day is approved (lunch and dinner are separate meals)
- ✅ second dinner is rejected
- ✅ next day lunch is allowed again
- ✅ outside meal time is rejected and nothing is recorded
- ✅ unpaid and partially-paid students are rejected
- ✅ partial payments can be allowed by an admin setting
- ✅ overdue payment is rejected after the grace period
- ✅ meal not in the student's plan is rejected
- ✅ invalid, malformed and forged QR codes are rejected
- ✅ inactive student is rejected
- ✅ regenerated QR code invalidates the previous one
- ✅ expired QR token is rejected
- ✅ students cannot scan
- ✅ every attempt is logged; only approvals create meal records
- ✅ admin can move the lunch window; scanning follows the new rule
- ✅ disabled dinner service is refused
- ✅ staff see only today's meal records

**Reports and dashboard**

- ✅ payment report totals and balances are correct
- ✅ meal report counts match the database
- ✅ monthly report is internally consistent
- ✅ attendance for a day lists present and absent active students
- ✅ CSV and PDF exports
- ✅ dashboard numbers match the database

**Notifications and reminders**

- ✅ due-soon reminder fires once, even when the job runs twice
- ✅ student reads and marks notifications
- ✅ broadcast to unpaid students

**Student portal and security**

- ✅ student overview shows plan, balance and history for themselves only
- ✅ student can update phone but not their status or plan
- ✅ malicious input is handled safely
- ✅ CSV export neutralises spreadsheet formulas
- ✅ unknown API routes return JSON 404
- ✅ admin cannot deactivate themselves; deactivated staff are signed out
- ✅ audit log records who did what

**Organizations and platform administration**

- ✅ platform admin can download a report from the selected tenant while retaining tenant routing
- ✅ platform admin creates an organization with an isolated database and first admin
- ✅ organization selection routes student registration and admin sessions to the selected tenant
- ✅ tenant sessions cannot switch organizations using a request header
- ✅ platform admin can open a tenant console, reset only that tenant, retain tenant admins/plans, and revoke deleted student sessions
- ✅ platform audit records resets, and deactivation revokes tenant sessions
- Browser UI checks for organization form input and the success verdict are in `e2e/run_e2e.py` (not run for this change).

**Database integrity**

- ✅ no foreign-key violations and SQLite integrity OK
- ✅ stored amount_paid always equals the sum of completed payments
- ✅ no duplicate meals per student/day/type; attendance matches meals
- ✅ database refuses a duplicate meal even if code is bypassed

**Session probe**

- ✅ GET /api/auth/session returns user or null without erroring

**QR secret rotation**

- ✅ an unreadable stored code is replaced automatically, and the old one stops scanning

## Browser suite

**Page sweep (48 checks):** every page for every role (admin 14 pages, staff 4, student 6) at desktop 1440×900 and phone 390×844. Each page must render without JavaScript errors, without a "Something went wrong" state, and without sideways scrolling. Full-page screenshots are written to `e2e/shots/`.

**Workflow checks:**

- ✅ role guard: staff redirected from /admin/settings
- ✅ role guard: student redirected from /admin/settings
- ✅ register: empty form shows field errors
- ✅ register: mismatched confirm caught
- ✅ register: success screen
- ✅ pending student sees review banner
- ✅ test setup: open a dinner window around now
- ✅ admin: pending filter lists new registration
- ✅ admin: approve -> Approved badge
- ✅ payment modal prefills balance
- ✅ duplicate reference rejected in UI
- ✅ overpayment rejected in UI
- ✅ payment recorded -> student ACTIVE
- ✅ QR code issued automatically
- ✅ suspended student has no live QR
- ✅ scan paid student -> Meal recorded (green success verdict with check mark)
- ✅ second scan same meal -> Already served
- ✅ lunch-only plan at dinner -> Not in meal plan
- ✅ dinner-only student at dinner -> approved or already served
- ✅ forged code -> Invalid QR code
- ✅ random QR content -> Invalid QR code
- ✅ overdue student -> Payment overdue
- ✅ session history lists scans
- ✅ staff today's meals shows the new meal
- ✅ staff blocked from admin API
- ✅ scanner page: no console errors
- ✅ camera mode degrades gracefully w/o camera
- ✅ student home: can eat this month
- ✅ student home: dinner collected today
- ✅ student QR renders
- ✅ student cannot read other students
- ✅ student notified of payment
- ✅ student pages: no console errors
- ✅ refund requires a reason
- ✅ refund applied -> payment shows Refunded
- ✅ full refund -> month status REFUNDED
- ✅ after refund scanner refuses (already served beats payment? no: payment checked first)
- ✅ monthly report preview
- ✅ payments report: CSV + PDF download
- ✅ meals report: CSV + PDF download
- ✅ attendance report: CSV + PDF download
- ✅ monthly report: CSV + PDF download
- ✅ broadcast sent
- ✅ run reminders (idempotent)
- ✅ settings: invalid lunch window rejected
- ✅ settings: valid change saved
- ✅ user created with temporary password
- ✅ new staff can sign in with temp password
- ✅ audit contains 'Payment refunded'
- ✅ audit contains 'Meal scan'
- ✅ audit contains 'Settings updated'
- ✅ audit contains 'Student status changed'
- ✅ audit contains 'Payment recorded'
- ✅ admin pages: no JS errors (4xx from deliberate bad input excluded)

## Bugs found and fixed during testing

- **Clean-install check:** the project was copied without `node_modules`, database or build, set up with `npm run setup`, started with `NODE_ENV=production`, and the full browser suite was run against it (102/102). That run found the next two issues.
- If `QR_SECRET` was changed after codes were issued, the QR pages failed because stored codes could no longer be decrypted. Now an unreadable code is replaced automatically for active students (logged in the audit trail), and the old code is refused at the scanner.
- The security headers always told browsers to upgrade to HTTPS, which would give a blank page to a phone opening the app over plain HTTP on the campus network. HTTPS-only headers (`upgrade-insecure-requests`, HSTS) are now sent only when `COOKIE_SECURE=true`.

- Session cookie expiry was computed from the (test) clock rather than as a max-age, so cookies were already expired in the browser. Switched to `maxAge`.
- On phones, the dashboard and student detail pages scrolled sideways because grid cells holding wide tables would not shrink. Fixed with `min-width: 0` on cards and compact tables on the dashboard.
- "Latest scans" was ordered by insertion id instead of scan time. Now ordered by `scanned_at`.
- The web app probed `/auth/me` on load, which logs a 401 in the browser console for signed-out visitors. Added `/auth/session`, which always answers 200.
- The admin student page requested a QR code for students who were not active yet (a harmless but noisy 404). It now explains that the code is issued on activation.
- Two API tests had stale expectations after a partial-payment scenario legitimately added a meal; they now derive expected counts from the database.

## Not covered by automated tests

- A real camera. Headless Chromium has none, so the tests check that camera mode fails gracefully and falls back to the keyboard / USB scanner input, which is the same code path after decoding. Try the camera on a phone or laptop: it needs `localhost` or HTTPS, since browsers only allow camera access on secure origins.
- Real SMS and email delivery. Both run in mock mode (logged, marked "Sent (mock)") until a provider is wired in.
- Printing. The print button builds a wallet-sized card in a hidden frame; the browser print dialog itself can't be automated.
