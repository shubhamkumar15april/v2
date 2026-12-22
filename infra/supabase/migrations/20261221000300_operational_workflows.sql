-- Optional workflows from the workflow specification (docs/audit/WORKFLOWS.md, round 8). Tables and columns
-- only: no database functions (ADR 0004). Every table carries branch_id and is reached only through
-- branch-scoped BFF queries.
SET search_path TO forge, extensions, public;

-- WF-26 check-out: one append-only row per attendance.
CREATE TABLE IF NOT EXISTS attendance_checkouts (
    attendance_id text NOT NULL,
    branch_id text NOT NULL,
    checked_out_at timestamp with time zone NOT NULL,
    recorded_by text NOT NULL,
    CONSTRAINT "PK_attendance_checkouts" PRIMARY KEY (attendance_id),
    CONSTRAINT "FK_attendance_checkouts_attendance" FOREIGN KEY (attendance_id) REFERENCES attendance (id) ON DELETE CASCADE,
    CONSTRAINT "FK_attendance_checkouts_branches" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

-- WF-13/14 suspension and reactivation: at most one open suspension per member, history kept.
CREATE TABLE IF NOT EXISTS member_suspensions (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    reason character varying(300) NOT NULL,
    suspended_at timestamp with time zone NOT NULL,
    suspended_by text NOT NULL,
    lifted_at timestamp with time zone,
    lifted_by text,
    lift_note character varying(300),
    CONSTRAINT "PK_member_suspensions" PRIMARY KEY (id),
    CONSTRAINT "FK_member_suspensions_branches" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_member_suspensions_members" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "CK_member_suspensions_lifted" CHECK ((lifted_at IS NULL) = (lifted_by IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "UX_member_suspensions_open" ON member_suspensions (member_id) WHERE lifted_at IS NULL;

-- WF-48 complaints.
CREATE TABLE IF NOT EXISTS complaints (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text,
    category character varying(32) NOT NULL,
    priority character varying(16) NOT NULL,
    subject character varying(200) NOT NULL,
    details character varying(2000) NOT NULL,
    status character varying(16) NOT NULL DEFAULT 'open',
    assignee_user_id text,
    resolution character varying(1000),
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    resolved_at timestamp with time zone,
    version integer NOT NULL DEFAULT 1,
    CONSTRAINT "PK_complaints" PRIMARY KEY (id),
    CONSTRAINT "FK_complaints_branches" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_complaints_members" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE SET NULL,
    CONSTRAINT "CK_complaints_category" CHECK (category IN ('facility', 'equipment', 'staff', 'class', 'billing', 'other')),
    CONSTRAINT "CK_complaints_priority" CHECK (priority IN ('low', 'normal', 'high')),
    CONSTRAINT "CK_complaints_status" CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
    CONSTRAINT "CK_complaints_resolution" CHECK (status NOT IN ('resolved', 'closed') OR resolution IS NOT NULL)
);

-- WF-43 staff shifts: a user never works two overlapping shifts, in any branch.
CREATE TABLE IF NOT EXISTS staff_shifts (
    id text NOT NULL,
    branch_id text NOT NULL,
    user_id text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    note character varying(200),
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_staff_shifts" PRIMARY KEY (id),
    CONSTRAINT "FK_staff_shifts_branches" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_staff_shifts_users" FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT "CK_staff_shifts_range" CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '16 hours'),
    CONSTRAINT excl_staff_shifts_overlap EXCLUDE USING gist (user_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
);

-- WF-57/58 (and WF-23) daily opening and closing: one open cash session per branch.
CREATE TABLE IF NOT EXISTS cash_sessions (
    id text NOT NULL,
    branch_id text NOT NULL,
    status character varying(16) NOT NULL DEFAULT 'open',
    currency character varying(3) NOT NULL,
    opening_float_minor bigint NOT NULL,
    opened_by text NOT NULL,
    opened_at timestamp with time zone NOT NULL,
    cash_in_minor bigint,
    cash_out_minor bigint,
    expected_minor bigint,
    counted_minor bigint,
    variance_minor bigint,
    close_note character varying(500),
    closed_by text,
    closed_at timestamp with time zone,
    CONSTRAINT "PK_cash_sessions" PRIMARY KEY (id),
    CONSTRAINT "FK_cash_sessions_branches" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_cash_sessions_status" CHECK (status IN ('open', 'closed')),
    CONSTRAINT "CK_cash_sessions_float" CHECK (opening_float_minor >= 0),
    CONSTRAINT "CK_cash_sessions_counted" CHECK (counted_minor IS NULL OR counted_minor >= 0),
    CONSTRAINT "CK_cash_sessions_closed" CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS "UX_cash_sessions_open" ON cash_sessions (branch_id) WHERE status = 'open';

-- WF-50 product sale: a retail price per stock item (NULL = not for sale).
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS sale_price_minor bigint;
ALTER TABLE inventory_items DROP CONSTRAINT IF EXISTS "CK_inventory_items_sale_price";
ALTER TABLE inventory_items ADD CONSTRAINT "CK_inventory_items_sale_price" CHECK (sale_price_minor IS NULL OR sale_price_minor >= 0);

-- WF-18 recurring billing: memberships the auto-renew run renews when they enter the renewal window.
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS auto_renew boolean NOT NULL DEFAULT false;

REVOKE ALL ON attendance_checkouts, member_suspensions, complaints, staff_shifts, cash_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON attendance_checkouts TO forge_runtime;
GRANT SELECT, INSERT, UPDATE ON member_suspensions, complaints, cash_sessions TO forge_runtime;
GRANT SELECT, INSERT, DELETE ON staff_shifts TO forge_runtime;

RESET search_path;
