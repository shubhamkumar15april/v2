-- Analytics rollups (ADR 0009). Small per-branch, per-day summary rows that the Python analytics
-- service (apps/analytics) reads instead of scanning the raw ledgers on every report request.
--
-- No database functions (ADR 0004): the rollup is computed by application code
-- (`forge-analytics rollup`), which runs bounded GROUP BY queries for the days that changed and
-- replaces those days' rows. Every table carries branch_id; every read filters by it.
SET search_path TO forge, extensions, public;

-- One row per branch and gym day (the branch's local calendar day).
-- Flow metrics (payments, refunds, expenses, check-ins, new members, renewals, class fill) are
-- recomputed whenever a day is dirty. Snapshot metrics (active_members, expiring_memberships) are
-- taken when the day is rolled up and kept once the day leaves the look-back window.
CREATE TABLE IF NOT EXISTS analytics_daily (
    branch_id text NOT NULL,
    day date NOT NULL,
    gross_payments_minor bigint NOT NULL DEFAULT 0,
    payments_count integer NOT NULL DEFAULT 0,
    refunds_minor bigint NOT NULL DEFAULT 0,
    refunds_count integer NOT NULL DEFAULT 0,
    expenses_minor bigint NOT NULL DEFAULT 0,
    check_ins integer NOT NULL DEFAULT 0,
    new_members integer NOT NULL DEFAULT 0,
    renewals integer NOT NULL DEFAULT 0,
    active_members integer NOT NULL DEFAULT 0,
    expiring_memberships integer NOT NULL DEFAULT 0,
    class_sessions integer NOT NULL DEFAULT 0,
    class_capacity integer NOT NULL DEFAULT 0,
    class_booked integer NOT NULL DEFAULT 0,
    class_waitlisted integer NOT NULL DEFAULT 0,
    computed_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_analytics_daily" PRIMARY KEY (branch_id, day),
    CONSTRAINT "FK_analytics_daily_branches" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

-- Payments by method per branch and day.
CREATE TABLE IF NOT EXISTS analytics_daily_payment_methods (
    branch_id text NOT NULL,
    day date NOT NULL,
    method character varying(64) NOT NULL,
    amount_minor bigint NOT NULL,
    payments_count integer NOT NULL,
    CONSTRAINT "PK_analytics_daily_payment_methods" PRIMARY KEY (branch_id, day, method),
    CONSTRAINT "FK_analytics_daily_payment_methods_branches" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

-- Check-ins by local hour of day per branch and gym day.
CREATE TABLE IF NOT EXISTS analytics_hourly_checkins (
    branch_id text NOT NULL,
    day date NOT NULL,
    hour smallint NOT NULL,
    check_ins integer NOT NULL,
    CONSTRAINT "PK_analytics_hourly_checkins" PRIMARY KEY (branch_id, day, hour),
    CONSTRAINT "CK_analytics_hourly_checkins_hour" CHECK (hour BETWEEN 0 AND 23),
    CONSTRAINT "FK_analytics_hourly_checkins_branches" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

-- Incremental state: rows created after `watermark` (less a safety overlap) mark their days dirty.
CREATE TABLE IF NOT EXISTS analytics_rollup_state (
    branch_id text NOT NULL,
    watermark timestamp with time zone NOT NULL,
    last_run_at timestamp with time zone NOT NULL,
    last_run_ms integer NOT NULL,
    last_days_recomputed integer NOT NULL,
    CONSTRAINT "PK_analytics_rollup_state" PRIMARY KEY (branch_id),
    CONSTRAINT "FK_analytics_rollup_state_branches" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

-- Dirty-day detection: "which rows arrived since the last run?" Payments and check-ins are append-only
-- (UPDATE/DELETE revoked), so created_at follows the physical row order and a BRIN index stays a
-- few pages per table with near-zero write cost. autosummarize lets autovacuum summarize each filled
-- block range promptly (unsummarized ranges are still scanned, so results are always complete).
-- Measured plans: docs/architecture/analytics.md.
CREATE INDEX IF NOT EXISTS "BX_payments_created_at" ON payments USING brin (created_at) WITH (autosummarize = on);
CREATE INDEX IF NOT EXISTS "BX_attendance_created_at" ON attendance USING brin (created_at) WITH (autosummarize = on);
-- (Refunds already have (branch_id, created_at); expenses are small enough that the planner scans them.)

-- Renewals per day: memberships that continue a previous one, by creation time. Partial, so it holds
-- only renewal rows; memberships has no created_at index otherwise.
CREATE INDEX IF NOT EXISTS "IX_memberships_branch_id_created_at_renewal" ON memberships (branch_id, created_at)
    WHERE previous_membership_id IS NOT NULL;

-- Roles. Both log in only after an operator sets a password (`forge-analytics set-role-passwords`).
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'forge_rollup') THEN
    CREATE ROLE forge_rollup LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'forge_analytics') THEN
    CREATE ROLE forge_analytics LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$role$;

REVOKE ALL ON analytics_daily, analytics_daily_payment_methods, analytics_hourly_checkins, analytics_rollup_state
  FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA forge TO forge_rollup, forge_analytics;

-- Writer: reads only the non-personal columns it aggregates, and writes only the rollup tables.
GRANT SELECT (id, time_zone) ON branches TO forge_rollup;
GRANT SELECT (branch_id, key, value) ON settings TO forge_rollup;
GRANT SELECT (branch_id, amount_minor, method, received_at, created_at) ON payments TO forge_rollup;
GRANT SELECT (branch_id, amount_minor, created_at) ON refunds TO forge_rollup;
GRANT SELECT (branch_id, amount_minor, expense_date, created_at) ON expenses TO forge_rollup;
GRANT SELECT (branch_id, member_id, checked_in_at, gym_day, created_at) ON attendance TO forge_rollup;
GRANT SELECT (id, branch_id, status, created_at) ON members TO forge_rollup;
GRANT SELECT (branch_id, member_id, previous_membership_id, start_date, end_date, status, cancel_effective_date, created_at)
  ON memberships TO forge_rollup;
GRANT SELECT (id, branch_id, starts_at, capacity, status) ON classes TO forge_rollup;
GRANT SELECT (branch_id, class_id, status) ON bookings TO forge_rollup;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON analytics_daily, analytics_daily_payment_methods, analytics_hourly_checkins, analytics_rollup_state TO forge_rollup;

-- Reader: the rollups and the branch facts needed to label them. No raw ledgers, no personal data.
GRANT SELECT ON analytics_daily, analytics_daily_payment_methods, analytics_hourly_checkins, analytics_rollup_state
  TO forge_analytics;
GRANT SELECT (id, name, time_zone, currency, financial_year_start_month) ON branches TO forge_analytics;

-- The app itself may read the rollups (e.g. a future in-process fallback); it never writes them.
GRANT SELECT ON analytics_daily, analytics_daily_payment_methods, analytics_hourly_checkins, analytics_rollup_state
  TO forge_runtime;

RESET search_path;
