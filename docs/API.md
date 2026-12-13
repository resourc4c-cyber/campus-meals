# API reference

Base path `/api`. JSON in, JSON out. Authentication is an `httpOnly`, `SameSite=Strict` session cookie (`cm_sid`) set by `POST /auth/login`. Sign-in and registration select an organization; the server binds each session to that organization's separate database, so changing a client-side organization selection cannot move a tenant session.

Every non-GET request must send the header `X-Requested-With: campus-meals` (CSRF protection); the web app does this automatically. Errors look like `{ "error": { "code": "VALIDATION_ERROR", "message": "…", "fields": { "email": "…" } } }`.

Rate limits: 600 requests/min per IP overall, login 20 attempts per 15 min per IP plus a 15-minute account lockout after 5 wrong passwords, self-registration limited per IP per hour, scanning 90/min per staff account.

## Public / any signed-in user

| Method | Path | Notes |
|---|---|---|
| GET | `/auth/organizations` | Active organizations available for sign-in and registration |
| POST | `/auth/login` | `{ email, password, organization_slug }`; use `organization_slug: "platform"` for platform administrators |
| POST | `/auth/logout` | revokes the session server-side |
| GET | `/auth/session` | `{ user }` or `{ user: null }` (never 401) |
| GET | `/auth/me` | current user, 401 if signed out |
| GET | `/auth/meta` | institution name, active meal plans, faculties, meal windows |
| POST | `/auth/register` | student self-registration → status PENDING; include `organization_slug` |
| POST | `/auth/change-password` | `{ current_password, new_password }`; signs out other devices |
| GET | `/me/notifications` | `?unread=true` |
| POST | `/me/notifications/read-all`, `/me/notifications/:id/read` | |
| GET | `/health` | liveness check |

## Student (role STUDENT; the student id always comes from the session)

| Endpoint | Returns |
|---|---|
| GET `/me/student/overview` | profile, bills, payments, meals, today's status |
| GET `/me/student/qr` | QR PNG (data URL) + payload; 404 until active |
| GET `/me/student/meals` | meal history, `?page=` |
| PATCH `/me/student/profile` | phone, emergency contact, photo |

## Staff (STAFF or ADMIN)

| Endpoint | Returns |
|---|---|
| GET `/staff/scan/status` | current meal, local time, today's counts, locations |
| POST `/staff/scan` | `{ payload, meal_type?, location? }` → `{ approved, result, title, message, student, payment, meal_type, scanned_at }` |
| GET `/staff/meals` | staff: always today; admin: `from`, `to`, `date`, `q`, `mealType`, `sort`, `page`, `pageSize` |

## Admin (role ADMIN)

| Area | Endpoints |
|---|---|
| Students | `GET /admin/students` (filters: `q, faculty, program, status, paymentStatus, mealPlanId, year, month, sort, dir, page, pageSize`), `POST /admin/students`, `GET/PATCH /admin/students/:id`, `POST /admin/students/:id/status` `{ status, reason }`, `GET/POST /admin/students/:id/qr` (POST regenerates, needs `reason`), `POST /admin/students/:id/reset-password` |
| Meal plan types | `GET/POST /admin/meal-plans`, `PATCH /admin/meal-plans/:id` |
| Monthly plans | `GET/POST /admin/payment-plans` (creating bills all approved/active students), `PATCH /admin/payment-plans/:id` |
| Balances | `GET /admin/subscriptions`, `PATCH /admin/subscriptions/:id` `{ amount_due, reason }` |
| Payments | `GET /admin/payments`, `POST /admin/payments` (optional `Idempotency-Key` header), `POST /admin/payments/:id/refund` `{ reason }` |
| Dashboard | `GET /admin/dashboard` |
| Attendance | `GET /admin/attendance?date=`, `GET /admin/attendance/summary?from=&to=` |
| Reports | `GET /admin/reports/{payments,meals,attendance,monthly}` with `format=json|csv|pdf` |
| Scan log | `GET /admin/scans` |
| Notifications | `GET /admin/notifications`, `POST /admin/notifications/broadcast`, `POST /admin/notifications/run-reminders` |
| Users | `GET/POST /admin/users`, `PATCH /admin/users/:id`, `POST /admin/users/:id/reset-password` |
| Settings | `GET/PATCH /admin/settings` |
| Audit | `GET /admin/audit` |

Report exports accept an optional `language=en|fr` query parameter. French exports localize report headings, statuses, and PDF labels; English is the default.

## Platform administrator (role SUPER_ADMIN)

Platform administrators sign in using `organization_slug: "platform"`. Organization administration endpoints are restricted to this role.

| Method | Path | Notes |
|---|---|---|
| GET | `/platform/organizations` | Organization list and per-tenant account counts |
| POST | `/platform/organizations` | Create an organization and its first administrator; database is provisioned separately |
| PATCH | `/platform/organizations/:id` | Activate or deactivate an organization |
| POST | `/platform/organizations/:id/reset` | Permanently clear operational/student data; requires `{ confirmation: organization_slug, reason }` |
| GET | `/platform/audit` | Platform organization lifecycle and reset audit |

A platform administrator can select an organization in the UI and open its regular admin console. Tenant sessions remain bound to their original organization. Resets retain the organization's metadata, administrators, staff, settings and plans; they remove students, student users and their sessions, payments, meals, attendance, QR tokens, notifications and the tenant audit history. The reset action is preserved in the platform audit log.
