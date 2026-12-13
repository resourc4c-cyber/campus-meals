# Database

SQLite via Node.js `node:sqlite` (Node.js 22.13+). The configured `DB_PATH` is retained as the `default` organization's database for existing installations. Platform metadata and session routing live in a sibling `${DB_PATH}.platform` database, and newly created organizations each receive a database under `${dirname(DB_PATH)}/organizations/`. All files are migrated automatically; foreign keys are enforced, WAL mode is on, and multi-step tenant writes run inside a transaction.

The platform registry maps opaque organization IDs to generated database keys; user-provided slugs are never used as file paths. Each authenticated tenant session is resolved server-side to its original organization database. Platform administrators can explicitly select a tenant for admin work, while tenant admins cannot switch databases by changing request headers or browser storage.

The full DDL is in [`server/src/db/schema.sql`](../server/src/db/schema.sql). It sticks to portable SQL (integers, text, `CHECK`, `UNIQUE`, foreign keys), so moving to PostgreSQL later is mostly a matter of swapping the driver in `server/src/db/index.js` and turning `INTEGER PRIMARY KEY` into identity columns. See "Why SQLite" in the README.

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
| `roles` | Tenant roles: ADMIN, STAFF, STUDENT; platform admins use ADMIN in the platform DB and are exposed as SUPER_ADMIN | name is one of the three |
| `users` | Every login (admin, staff, student). scrypt password hash, lockout counters | email unique (case-insensitive) |
| `sessions` | Server-side sessions. Only a SHA-256 hash of the cookie token is stored | token hash unique; revocable; expiry |
| `staff` | Staff number, position, default scanner location | one per user |
| `meal_plans` | Plan types: Full board 30,000 RWF, Lunch only 18,000, Dinner only 15,000 | code unique; which meals are included |
| `students` | Profile, faculty, program, year, photo, emergency contact, status | student ID, email, random `internal_id` unique |
| `payment_plans` | One row per month: due date + grace days | month unique (`YYYY-MM`) |
| `subscriptions` | A student's bill for a month: amount due, paid, refunded, status | one per student per month; `amount_paid <= amount_due` |
| `payments` | Every payment and refund | transaction reference unique; idempotency key unique |
| `qr_tokens` | QR tokens stored as HMAC hash (lookup) + AES-GCM ciphertext (re-display). No personal data inside the code | at most one live token per student (partial unique index) |
| `meal_records` | Meals actually served | **one lunch and one dinner per student per day** (`UNIQUE(student_id, meal_date, meal_type)`) |
| `scan_attempts` | Every scan, approved or refused, with result code and message | — |
| `attendance` | Per student per day: present, lunch/dinner flags, first/last seen | one row per student per day |
| `notifications` | In-app, SMS and email messages with delivery status | `dedupe_key` unique, so a reminder can't be sent twice |
| `audit_logs` | Who did what, old/new values, reason, IP | append-only from the application |
| `settings` | Meal windows, grace days, reminder schedule, QR validity, scanner locations (JSON values) | key unique |
| `organizations` (platform DB) | Organization slug/name/status and generated database key | slug and database key unique |
| `session_routes` (platform DB) | Maps a hashed session token to its organization; null organization denotes platform admin | token hash primary key |
| `platform_audit_logs` (platform DB) | Organization creation/status and tenant reset events | reset history survives tenant reset |
| `platform_admin_links` (tenant DB) | Non-login local identity for recording platform admin actions against tenant foreign keys | one link per platform administrator |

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
