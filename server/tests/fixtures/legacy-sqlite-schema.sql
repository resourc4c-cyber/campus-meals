-- Campus Meals database schema (SQLite dialect, written to port cleanly to PostgreSQL).
-- Money is stored as INTEGER RWF (no decimals) to avoid floating-point errors.
-- Dates are ISO strings: 'YYYY-MM-DD' for calendar dates, full ISO-8601 UTC for timestamps.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  applied_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Named custom roles and user permission overrides for organization administration.
CREATE TABLE IF NOT EXISTS custom_roles (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  permissions TEXT NOT NULL DEFAULT '[]',
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS user_permissions (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission  TEXT NOT NULL,
  granted_by  INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, permission)
);

-- Password reset and TOTP secrets are stored independently in each organization database.
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash  TEXT NOT NULL UNIQUE,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS totp_secrets (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  secret_enc     TEXT NOT NULL,
  recovery_codes TEXT NOT NULL DEFAULT '[]',
  enabled        INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  enrolled_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  enabled_at     TEXT
);

CREATE TABLE IF NOT EXISTS roles (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE CHECK (name IN ('ADMIN','STAFF','STUDENT')),
  description TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id      TEXT NOT NULL UNIQUE,
  email          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash  TEXT NOT NULL,
  role_id        INTEGER NOT NULL REFERENCES roles(id),
  full_name      TEXT NOT NULL,
  phone          TEXT,
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  failed_logins  INTEGER NOT NULL DEFAULT 0,
  locked_until   TEXT,
  last_login_at  TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role_id);

CREATE TABLE IF NOT EXISTS sessions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash   TEXT NOT NULL UNIQUE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip           TEXT,
  user_agent   TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at   TEXT NOT NULL,
  revoked_at   TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Meal plan types a student can subscribe to (fees are editable by admins).
CREATE TABLE IF NOT EXISTS meal_plans (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  code             TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  includes_lunch   INTEGER NOT NULL CHECK (includes_lunch IN (0,1)),
  includes_dinner  INTEGER NOT NULL CHECK (includes_dinner IN (0,1)),
  monthly_fee      INTEGER NOT NULL CHECK (monthly_fee >= 0),
  is_active        INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (includes_lunch = 1 OR includes_dinner = 1)
);

CREATE TABLE IF NOT EXISTS students (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  internal_id       TEXT NOT NULL UNIQUE,              -- e.g. STU-7F3K9Q2M (random, non-sequential)
  user_id           INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  student_number    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name         TEXT NOT NULL,
  phone             TEXT NOT NULL,
  email             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  gender            TEXT NOT NULL CHECK (gender IN ('MALE','FEMALE','OTHER','PREFER_NOT_TO_SAY')),
  faculty           TEXT NOT NULL,
  program           TEXT NOT NULL,
  year_of_study     INTEGER NOT NULL CHECK (year_of_study BETWEEN 1 AND 7),
  registration_date TEXT NOT NULL,
  meal_plan_id      INTEGER NOT NULL REFERENCES meal_plans(id),
  status            TEXT NOT NULL DEFAULT 'PENDING'
                    CHECK (status IN ('PENDING','APPROVED','ACTIVE','INACTIVE','SUSPENDED','REJECTED')),
  photo_data        TEXT,                              -- small data: URL (resized client-side)
  emergency_name    TEXT,
  emergency_phone   TEXT,
  approved_by       INTEGER REFERENCES users(id),
  approved_at       TEXT,
  created_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at        TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_students_status  ON students(status);
CREATE INDEX IF NOT EXISTS idx_students_faculty ON students(faculty);
CREATE INDEX IF NOT EXISTS idx_students_name    ON students(full_name);
CREATE INDEX IF NOT EXISTS idx_students_phone   ON students(phone);

CREATE TABLE IF NOT EXISTS staff (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id       INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  staff_number  TEXT NOT NULL UNIQUE,
  position      TEXT NOT NULL,
  location      TEXT,                                   -- default serving point
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- A billing month, e.g. "September 2026". Called "payment plan" in the brief.
CREATE TABLE IF NOT EXISTS payment_plans (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  month       TEXT NOT NULL UNIQUE CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  title       TEXT NOT NULL,
  due_date    TEXT NOT NULL,
  grace_days  INTEGER NOT NULL DEFAULT 5 CHECK (grace_days BETWEEN 0 AND 31),
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- One row per student per billing month: what they owe and where they stand.
CREATE TABLE IF NOT EXISTS subscriptions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id       INTEGER NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  payment_plan_id  INTEGER NOT NULL REFERENCES payment_plans(id) ON DELETE RESTRICT,
  meal_plan_id     INTEGER NOT NULL REFERENCES meal_plans(id),
  amount_due       INTEGER NOT NULL CHECK (amount_due >= 0),
  amount_paid      INTEGER NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  amount_refunded  INTEGER NOT NULL DEFAULT 0 CHECK (amount_refunded >= 0),
  status           TEXT NOT NULL DEFAULT 'UNPAID'
                   CHECK (status IN ('PAID','PARTIALLY_PAID','UNPAID','OVERDUE','REFUNDED')),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (student_id, payment_plan_id),
  CHECK (amount_paid <= amount_due)
);
CREATE INDEX IF NOT EXISTS idx_subs_plan_status ON subscriptions(payment_plan_id, status);

CREATE TABLE IF NOT EXISTS payments (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id  INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE RESTRICT,
  student_id       INTEGER NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  amount           INTEGER NOT NULL CHECK (amount > 0),
  method           TEXT NOT NULL CHECK (method IN ('CASH','MOBILE_MONEY','BANK_TRANSFER','CARD')),
  reference        TEXT NOT NULL UNIQUE COLLATE NOCASE,  -- transaction / receipt number
  paid_on          TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED','REFUNDED')),
  notes            TEXT,
  recorded_by      INTEGER NOT NULL REFERENCES users(id),
  idempotency_key  TEXT UNIQUE,
  refunded_by      INTEGER REFERENCES users(id),
  refunded_at      TEXT,
  refund_reason    TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_student ON payments(student_id);
CREATE INDEX IF NOT EXISTS idx_payments_paid_on ON payments(paid_on);

-- QR tokens: we store a SHA-256 hash for lookup and an AES-GCM ciphertext so the
-- student can re-display their code. The raw token never sits in the DB in plain text.
CREATE TABLE IF NOT EXISTS qr_tokens (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id   INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  token_enc    TEXT NOT NULL,
  token_hint   TEXT NOT NULL,                           -- first 6 chars, for staff/audit display
  created_by   INTEGER REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at   TEXT,
  revoked_at   TEXT,
  revoke_reason TEXT
);
CREATE INDEX IF NOT EXISTS idx_qr_student ON qr_tokens(student_id);
-- At most one live (non-revoked) token per student.
CREATE UNIQUE INDEX IF NOT EXISTS uq_qr_one_live ON qr_tokens(student_id) WHERE revoked_at IS NULL;

-- Served meals only. The UNIQUE constraint is the last line of defence against double serving.
CREATE TABLE IF NOT EXISTS meal_records (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id     INTEGER NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  meal_date      TEXT NOT NULL,                         -- local (campus timezone) date
  meal_type      TEXT NOT NULL CHECK (meal_type IN ('LUNCH','DINNER')),
  served_at      TEXT NOT NULL,                         -- UTC timestamp
  staff_user_id  INTEGER NOT NULL REFERENCES users(id),
  qr_token_id    INTEGER REFERENCES qr_tokens(id),
  location       TEXT,
  status         TEXT NOT NULL DEFAULT 'SERVED' CHECK (status IN ('SERVED')),
  UNIQUE (student_id, meal_date, meal_type)
);
CREATE INDEX IF NOT EXISTS idx_meals_date_type ON meal_records(meal_date, meal_type);

-- Every scan, approved or not, for auditing and fraud review.
CREATE TABLE IF NOT EXISTS scan_attempts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id     INTEGER REFERENCES students(id) ON DELETE SET NULL,
  qr_token_id    INTEGER REFERENCES qr_tokens(id) ON DELETE SET NULL,
  token_hint     TEXT,
  meal_type      TEXT CHECK (meal_type IN ('LUNCH','DINNER') OR meal_type IS NULL),
  meal_date      TEXT NOT NULL,
  result         TEXT NOT NULL,                         -- APPROVED, ALREADY_SERVED, PAYMENT_NOT_VALID, ...
  message        TEXT NOT NULL,
  staff_user_id  INTEGER NOT NULL REFERENCES users(id),
  location       TEXT,
  meal_record_id INTEGER REFERENCES meal_records(id),
  scanned_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scans_date ON scan_attempts(meal_date);
CREATE INDEX IF NOT EXISTS idx_scans_student ON scan_attempts(student_id);

-- Daily attendance, derived from served meals (one row per student per active day).
CREATE TABLE IF NOT EXISTS attendance (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id      INTEGER NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  attend_date     TEXT NOT NULL,
  first_seen_at   TEXT NOT NULL,
  last_seen_at    TEXT NOT NULL,
  lunch_served    INTEGER NOT NULL DEFAULT 0 CHECK (lunch_served IN (0,1)),
  dinner_served   INTEGER NOT NULL DEFAULT 0 CHECK (dinner_served IN (0,1)),
  UNIQUE (student_id, attend_date)
);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(attend_date);

CREATE TABLE IF NOT EXISTS notifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type        TEXT NOT NULL,                            -- PAYMENT_DUE, PAYMENT_OVERDUE, PAYMENT_RECORDED, MEAL_RECORDED, ...
  title       TEXT NOT NULL,
  message     TEXT NOT NULL,
  channel     TEXT NOT NULL DEFAULT 'IN_APP' CHECK (channel IN ('IN_APP','EMAIL','SMS')),
  delivery_status TEXT NOT NULL DEFAULT 'DELIVERED'
              CHECK (delivery_status IN ('PENDING','DELIVERED','MOCK_SENT','FAILED')),
  dedupe_key  TEXT UNIQUE,                              -- stops the same reminder going out twice
  read_at     TEXT,
  created_by  INTEGER REFERENCES users(id),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, read_at);

CREATE TABLE IF NOT EXISTS audit_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_label   TEXT,                                    -- snapshot of name/email at time of action
  action       TEXT NOT NULL,
  entity_type  TEXT,
  entity_id    TEXT,
  old_values   TEXT,                                    -- JSON
  new_values   TEXT,                                    -- JSON
  reason       TEXT,
  ip           TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,                            -- JSON
  updated_by  INTEGER REFERENCES users(id),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Platform registry. The platform database stores organization metadata and
-- session routing; each organization's operational records live in its own DB.
CREATE TABLE IF NOT EXISTS organizations (
  id          TEXT PRIMARY KEY,
  slug        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name        TEXT NOT NULL,
  db_key      TEXT NOT NULL UNIQUE,
  is_active   INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS session_routes (
  token_hash  TEXT PRIMARY KEY,
  org_id      TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS platform_audit_logs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_label   TEXT,
  action       TEXT NOT NULL,
  org_id       TEXT REFERENCES organizations(id) ON DELETE SET NULL,
  details      TEXT,
  ip           TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS platform_admin_links (
  platform_user_id INTEGER PRIMARY KEY,
  tenant_user_id   INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE
);
