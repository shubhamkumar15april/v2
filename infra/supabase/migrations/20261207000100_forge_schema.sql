-- Initial Forge schema derived from the eight checked-in EF migrations.
-- Supabase Auth tables are managed by Supabase. Forge data lives in a private schema.
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE SCHEMA forge;
REVOKE ALL ON SCHEMA forge FROM PUBLIC, anon, authenticated;
SET search_path TO forge, extensions, public;

CREATE TABLE attendance (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    checked_in_at timestamp with time zone NOT NULL,
    gym_day date NOT NULL,
    source character varying(32) NOT NULL,
    recorded_by text NOT NULL,
    override_reason character varying(300),
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_attendance" PRIMARY KEY (id)
);

CREATE TABLE audit_events (
    id text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    actor_user_id text,
    actor_role character varying(32) NOT NULL,
    action character varying(100) NOT NULL,
    entity_type character varying(64) NOT NULL,
    entity_id character varying(128) NOT NULL,
    branch_id text NOT NULL,
    metadata jsonb NOT NULL,
    request_id character varying(128) NOT NULL,
    ip_address character varying(64),
    CONSTRAINT "PK_audit_events" PRIMARY KEY (id)
);

CREATE TABLE bookings (
    id text NOT NULL,
    branch_id text NOT NULL,
    class_id text NOT NULL,
    member_id text NOT NULL,
    status character varying(32) NOT NULL,
    waitlist_seq integer,
    skip_reason character varying(300),
    late_cancel boolean NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    cancelled_at timestamp with time zone,
    CONSTRAINT "PK_bookings" PRIMARY KEY (id)
);

CREATE TABLE branches (
    id text NOT NULL,
    name character varying(200) NOT NULL,
    time_zone character varying(100) NOT NULL,
    currency character varying(3) NOT NULL,
    default_country_code character varying(8) NOT NULL,
    financial_year_start_month smallint NOT NULL,
    is_default boolean NOT NULL,
    version integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_branches" PRIMARY KEY (id)
);

CREATE TABLE classes (
    id text NOT NULL,
    branch_id text NOT NULL,
    name character varying(200) NOT NULL,
    trainer_id text,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    capacity integer NOT NULL,
    status character varying(32) NOT NULL,
    version integer NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_classes" PRIMARY KEY (id),
    CONSTRAINT ck_classes_cap CHECK (capacity > 0),
    CONSTRAINT ck_classes_dates CHECK (ends_at > starts_at)
);

CREATE TABLE deletion_requests (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    requested_by_user_id text NOT NULL,
    reason character varying(500) NOT NULL,
    status character varying(32) NOT NULL,
    reviewed_by_user_id text,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_deletion_requests" PRIMARY KEY (id)
);

CREATE TABLE freezes (
    id text NOT NULL,
    branch_id text NOT NULL,
    membership_id text NOT NULL,
    start_date date NOT NULL,
    planned_resume_date date NOT NULL,
    remaining_days integer NOT NULL,
    resumed_on date,
    new_end_date date,
    status character varying(32) NOT NULL,
    reason character varying(300) NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_freezes" PRIMARY KEY (id),
    CONSTRAINT ck_freezes_dates CHECK (planned_resume_date > start_date)
);

CREATE TABLE idempotency_records (
    branch_id text NOT NULL,
    user_id text NOT NULL,
    key character varying(128) NOT NULL,
    request_hash character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    response_status integer,
    response_body jsonb,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_idempotency_records" PRIMARY KEY (branch_id, user_id, key)
);

CREATE TABLE invoice_sequences (
    branch_id text NOT NULL,
    financial_year integer NOT NULL,
    last_number integer NOT NULL,
    CONSTRAINT "PK_invoice_sequences" PRIMARY KEY (branch_id, financial_year)
);

CREATE TABLE invoices (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    membership_id text,
    number character varying(64) NOT NULL,
    issue_date date NOT NULL,
    due_date date NOT NULL,
    status character varying(32) NOT NULL,
    total_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    void_reason character varying(300),
    voided_by text,
    voided_at timestamp with time zone,
    version integer NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_invoices" PRIMARY KEY (id),
    CONSTRAINT ck_invoices_total CHECK (total_minor >= 0)
);

CREATE TABLE job_checkpoints (
    id text NOT NULL,
    branch_id text NOT NULL,
    job_type character varying(64) NOT NULL,
    effective_through_gym_day date,
    updated_at timestamp with time zone NOT NULL,
    last_successful_run_id text,
    CONSTRAINT "PK_job_checkpoints" PRIMARY KEY (id)
);

CREATE TABLE job_runs (
    id text NOT NULL,
    branch_id text NOT NULL,
    job_type character varying(64) NOT NULL,
    started_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    effective_from_gym_day date NOT NULL,
    effective_through_gym_day date NOT NULL,
    status character varying(32) NOT NULL,
    processed_count integer NOT NULL,
    failed_count integer NOT NULL,
    safe_error_summary character varying(500),
    CONSTRAINT "PK_job_runs" PRIMARY KEY (id)
);

CREATE TABLE member_sequences (
    branch_id text NOT NULL,
    last_number integer NOT NULL,
    CONSTRAINT "PK_member_sequences" PRIMARY KEY (branch_id)
);

CREATE TABLE membership_events (
    id text NOT NULL,
    branch_id text NOT NULL,
    membership_id text NOT NULL,
    event_key character varying(200) NOT NULL,
    type character varying(64) NOT NULL,
    occurred_on date NOT NULL,
    actor_user_id text,
    payload jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_membership_events" PRIMARY KEY (id)
);

CREATE TABLE memberships (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    plan_version_id text NOT NULL,
    previous_membership_id text,
    start_date date NOT NULL,
    end_date date NOT NULL,
    status character varying(32) NOT NULL,
    cancel_effective_date date,
    price_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_memberships" PRIMARY KEY (id),
    CONSTRAINT ck_memberships_dates CHECK (end_date >= start_date)
);

CREATE TABLE payment_allocations (
    id text NOT NULL,
    branch_id text NOT NULL,
    payment_id text NOT NULL,
    invoice_id text NOT NULL,
    amount_minor bigint NOT NULL,
    refund_id text,
    reason character varying(300),
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_payment_allocations" PRIMARY KEY (id),
    CONSTRAINT ck_alloc_nonzero CHECK (amount_minor <> 0)
);

CREATE TABLE payments (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    amount_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    method character varying(64) NOT NULL,
    received_at timestamp with time zone NOT NULL,
    external_reference character varying(128),
    recorded_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_payments" PRIMARY KEY (id),
    CONSTRAINT ck_payments_amt CHECK (amount_minor > 0)
);

CREATE TABLE plans (
    id text NOT NULL,
    branch_id text NOT NULL,
    name character varying(200) NOT NULL,
    description character varying(1000) NOT NULL,
    active boolean NOT NULL,
    version integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_plans" PRIMARY KEY (id)
);

CREATE TABLE privacy_action_tombstones (
    id text NOT NULL,
    branch_id text NOT NULL,
    target_type character varying(64) NOT NULL,
    target_id character varying(128) NOT NULL,
    action_type character varying(64) NOT NULL,
    effective_at timestamp with time zone NOT NULL,
    reason_code character varying(64) NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_privacy_action_tombstones" PRIMARY KEY (id)
);

CREATE TABLE refunds (
    id text NOT NULL,
    branch_id text NOT NULL,
    payment_id text NOT NULL,
    amount_minor bigint NOT NULL,
    reason character varying(300) NOT NULL,
    approved_by text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_refunds" PRIMARY KEY (id),
    CONSTRAINT ck_refunds_amt CHECK (amount_minor > 0)
);

CREATE TABLE settings (
    branch_id text NOT NULL,
    key character varying(100) NOT NULL,
    value jsonb NOT NULL,
    version integer NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_settings" PRIMARY KEY (branch_id, key)
);

CREATE TABLE setup_tokens (
    id text NOT NULL,
    token_hash character varying(128) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_setup_tokens" PRIMARY KEY (id)
);

CREATE TABLE trainer_assignments (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    trainer_id text NOT NULL,
    assigned_from date NOT NULL,
    assigned_to date,
    assigned_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_trainer_assignments" PRIMARY KEY (id)
);

CREATE TABLE trainers (
    id text NOT NULL,
    branch_id text NOT NULL,
    name character varying(200) NOT NULL,
    specialty character varying(200) NOT NULL,
    phone character varying(32),
    email character varying(320),
    status character varying(32) NOT NULL,
    version integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_trainers" PRIMARY KEY (id)
);

CREATE TABLE users (
    id text NOT NULL,
    email character varying(320) NOT NULL,
    display_name character varying(200) NOT NULL,
    password_hash text NOT NULL,
    role character varying(32) NOT NULL,
    status character varying(32) NOT NULL,
    must_change_password boolean NOT NULL,
    failed_login_count integer NOT NULL,
    locked_until timestamp with time zone,
    security_stamp character varying(128) NOT NULL,
    member_id text,
    trainer_id text,
    mfa_enabled boolean NOT NULL,
    version integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_login_at timestamp with time zone,
    CONSTRAINT "PK_users" PRIMARY KEY (id)
);

CREATE TABLE members (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_code character varying(32) NOT NULL,
    first_name character varying(120) NOT NULL,
    last_name character varying(120) NOT NULL,
    phone character varying(32),
    allow_duplicate_phone boolean NOT NULL,
    duplicate_phone_reason character varying(300),
    email character varying(320),
    notes character varying(2000),
    legacy_reference character varying(128),
    status character varying(32) NOT NULL,
    version integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    anonymized_at timestamp with time zone,
    CONSTRAINT "PK_members" PRIMARY KEY (id),
    CONSTRAINT "FK_members_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

CREATE TABLE invoice_lines (
    id text NOT NULL,
    invoice_id text NOT NULL,
    description character varying(300) NOT NULL,
    quantity integer NOT NULL,
    unit_price_minor bigint NOT NULL,
    amount_minor bigint NOT NULL,
    plan_version_id text,
    CONSTRAINT "PK_invoice_lines" PRIMARY KEY (id),
    CONSTRAINT ck_inv_line_amt CHECK (amount_minor >= 0),
    CONSTRAINT ck_inv_line_qty CHECK (quantity > 0),
    CONSTRAINT ck_inv_line_unit CHECK (unit_price_minor >= 0),
    CONSTRAINT "FK_invoice_lines_invoices_invoice_id" FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE CASCADE
);

CREATE TABLE plan_versions (
    id text NOT NULL,
    plan_id text NOT NULL,
    version_no integer NOT NULL,
    duration_days integer NOT NULL,
    price_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    freeze_allowed boolean NOT NULL,
    max_freeze_days integer NOT NULL,
    effective_from date NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_plan_versions" PRIMARY KEY (id),
    CONSTRAINT ck_plan_version_duration CHECK (duration_days > 0),
    CONSTRAINT ck_plan_version_freeze CHECK (max_freeze_days >= 0),
    CONSTRAINT ck_plan_version_price CHECK (price_minor >= 0),
    CONSTRAINT "FK_plan_versions_plans_plan_id" FOREIGN KEY (plan_id) REFERENCES plans (id) ON DELETE CASCADE
);

CREATE TABLE trainer_availability (
    id text NOT NULL,
    branch_id text NOT NULL,
    trainer_id text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_trainer_availability" PRIMARY KEY (id),
    CONSTRAINT ck_trainer_avail_range CHECK (ends_at > starts_at),
    CONSTRAINT "FK_trainer_availability_trainers_trainer_id" FOREIGN KEY (trainer_id) REFERENCES trainers (id) ON DELETE CASCADE
);

CREATE TABLE sessions (
    id character varying(128) NOT NULL,
    user_id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    last_seen_at timestamp with time zone NOT NULL,
    idle_expires_at timestamp with time zone NOT NULL,
    absolute_expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    revoke_reason character varying(100),
    client_summary character varying(200) NOT NULL,
    CONSTRAINT "PK_sessions" PRIMARY KEY (id),
    CONSTRAINT "FK_sessions_users_user_id" FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE TABLE user_branches (
    user_id text NOT NULL,
    branch_id text NOT NULL,
    CONSTRAINT "PK_user_branches" PRIMARY KEY (user_id, branch_id),
    CONSTRAINT "FK_user_branches_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_user_branches_users_user_id" FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX "IX_attendance_branch_id_gym_day" ON attendance (branch_id, gym_day);

CREATE INDEX "IX_attendance_member_id_checked_in_at" ON attendance (member_id, checked_in_at);

CREATE INDEX "IX_audit_events_branch_id_occurred_at" ON audit_events (branch_id, occurred_at);

CREATE UNIQUE INDEX "IX_bookings_class_id_member_id" ON bookings (class_id, member_id) WHERE status IN ('booked', 'waitlisted');

CREATE UNIQUE INDEX "IX_bookings_class_id_waitlist_seq" ON bookings (class_id, waitlist_seq) WHERE status = 'waitlisted';

CREATE INDEX "IX_classes_branch_id_starts_at" ON classes (branch_id, starts_at);

CREATE UNIQUE INDEX "IX_deletion_requests_member_id" ON deletion_requests (member_id) WHERE status = 'pending';

CREATE UNIQUE INDEX "IX_freezes_membership_id" ON freezes (membership_id) WHERE status IN ('scheduled', 'active');

CREATE INDEX "IX_invoice_lines_invoice_id" ON invoice_lines (invoice_id);

CREATE UNIQUE INDEX "IX_invoices_branch_id_number" ON invoices (branch_id, number);

CREATE INDEX "IX_invoices_branch_id_status_due_date" ON invoices (branch_id, status, due_date);

CREATE UNIQUE INDEX "IX_job_checkpoints_branch_id_job_type" ON job_checkpoints (branch_id, job_type);

CREATE UNIQUE INDEX "IX_members_branch_id_legacy_reference" ON members (branch_id, legacy_reference) WHERE legacy_reference IS NOT NULL;

CREATE UNIQUE INDEX "IX_members_branch_id_member_code" ON members (branch_id, member_code);

CREATE UNIQUE INDEX "IX_members_branch_id_phone" ON members (branch_id, phone) WHERE status <> 'anonymized' AND allow_duplicate_phone = false AND phone IS NOT NULL;

CREATE UNIQUE INDEX "IX_membership_events_event_key" ON membership_events (event_key);

CREATE INDEX "IX_memberships_branch_id_member_id_status" ON memberships (branch_id, member_id, status);

CREATE UNIQUE INDEX "IX_memberships_previous_membership_id" ON memberships (previous_membership_id) WHERE previous_membership_id IS NOT NULL;

CREATE INDEX "IX_payment_allocations_invoice_id" ON payment_allocations (invoice_id);

CREATE INDEX "IX_payment_allocations_payment_id" ON payment_allocations (payment_id);

CREATE INDEX "IX_payments_branch_id_member_id" ON payments (branch_id, member_id);

CREATE UNIQUE INDEX "IX_payments_branch_id_method_external_reference" ON payments (branch_id, method, external_reference) WHERE external_reference IS NOT NULL;

CREATE UNIQUE INDEX "IX_plan_versions_plan_id_version_no" ON plan_versions (plan_id, version_no);

CREATE INDEX "IX_plans_branch_id" ON plans (branch_id);

CREATE INDEX "IX_refunds_payment_id" ON refunds (payment_id);

CREATE INDEX "IX_sessions_user_id" ON sessions (user_id);

CREATE UNIQUE INDEX "IX_setup_tokens_token_hash" ON setup_tokens (token_hash);

CREATE UNIQUE INDEX "IX_trainer_assignments_member_id" ON trainer_assignments (member_id) WHERE assigned_to IS NULL;

CREATE INDEX "IX_trainer_availability_trainer_id" ON trainer_availability (trainer_id);

CREATE INDEX "IX_trainers_branch_id" ON trainers (branch_id);

CREATE INDEX "IX_user_branches_branch_id" ON user_branches (branch_id);

CREATE UNIQUE INDEX "IX_users_member_id" ON users (member_id) WHERE member_id IS NOT NULL;

CREATE UNIQUE INDEX "IX_users_trainer_id" ON users (trainer_id) WHERE trainer_id IS NOT NULL;

CREATE UNIQUE INDEX ux_users_email_lower ON users (LOWER(email));

ALTER TABLE memberships
ADD CONSTRAINT excl_memberships_no_overlap
EXCLUDE USING gist (member_id WITH =, daterange(start_date, end_date, '[]') WITH &&)
WHERE (status <> 'cancelled');

ALTER TABLE classes
ADD CONSTRAINT excl_classes_trainer_overlap
EXCLUDE USING gist (trainer_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
WHERE (status = 'scheduled' AND trainer_id IS NOT NULL);

ALTER TABLE trainer_availability
ADD CONSTRAINT excl_trainer_availability_overlap
EXCLUDE USING gist (trainer_id WITH =, tstzrange(starts_at, ends_at) WITH &&);

CREATE INDEX ix_members_first_name_trgm ON members USING gin (first_name gin_trgm_ops);

CREATE INDEX ix_members_last_name_trgm ON members USING gin (last_name gin_trgm_ops);

CREATE INDEX ix_members_email_trgm ON members USING gin (email gin_trgm_ops);

CREATE INDEX ix_members_phone_trgm ON members USING gin (phone gin_trgm_ops);

CREATE INDEX ix_members_code_trgm ON members USING gin (member_code gin_trgm_ops);

CREATE TABLE announcements (
    id text NOT NULL,
    branch_id text NOT NULL,
    title character varying(200) NOT NULL,
    body character varying(4000) NOT NULL,
    audience character varying(32) NOT NULL,
    publish_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone,
    version integer NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_announcements" PRIMARY KEY (id)
);

CREATE TABLE assessments (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    assessed_on date NOT NULL,
    assessor_user_id text NOT NULL,
    measures jsonb NOT NULL,
    notes character varying(2000),
    consent_id text NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_assessments" PRIMARY KEY (id)
);

CREATE TABLE assets (
    id text NOT NULL,
    branch_id text NOT NULL,
    asset_tag character varying(64) NOT NULL,
    name character varying(200) NOT NULL,
    serial_number character varying(128),
    purchase_date date,
    warranty_until date,
    location character varying(200) NOT NULL,
    status character varying(32) NOT NULL,
    version integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_assets" PRIMARY KEY (id)
);

CREATE TABLE consents (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    purpose character varying(64) NOT NULL,
    granted_at timestamp with time zone NOT NULL,
    withdrawn_at timestamp with time zone,
    evidence_note character varying(500) NOT NULL,
    recorded_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_consents" PRIMARY KEY (id)
);

CREATE TABLE expenses (
    id text NOT NULL,
    branch_id text NOT NULL,
    category character varying(100) NOT NULL,
    amount_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    expense_date date NOT NULL,
    supplier character varying(200) NOT NULL,
    reference character varying(200),
    reverses_expense_id text,
    reversal_reason character varying(500),
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_expenses" PRIMARY KEY (id),
    CONSTRAINT ck_expenses_nonzero CHECK (amount_minor <> 0)
);

CREATE TABLE export_artifacts (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    token_hash character varying(128) NOT NULL,
    file_path character varying(500) NOT NULL,
    content_type character varying(64) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT "PK_export_artifacts" PRIMARY KEY (id)
);

CREATE TABLE import_previews (
    id text NOT NULL,
    branch_id text NOT NULL,
    created_by text NOT NULL,
    file_hash character varying(128) NOT NULL,
    total_rows integer NOT NULL,
    valid_row_count integer NOT NULL,
    parsed_rows jsonb NOT NULL,
    errors jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    applied_at timestamp with time zone,
    CONSTRAINT "PK_import_previews" PRIMARY KEY (id)
);

CREATE TABLE inventory_items (
    id text NOT NULL,
    branch_id text NOT NULL,
    name character varying(200) NOT NULL,
    category character varying(100) NOT NULL,
    unit character varying(32) NOT NULL,
    reorder_threshold integer NOT NULL,
    supplier character varying(200) NOT NULL,
    unit_cost_minor bigint NOT NULL,
    currency character varying(3) NOT NULL,
    version integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_inventory_items" PRIMARY KEY (id),
    CONSTRAINT ck_inventory_reorder_nonneg CHECK (reorder_threshold >= 0)
);

CREATE TABLE inventory_movements (
    id text NOT NULL,
    branch_id text NOT NULL,
    item_id text NOT NULL,
    delta integer NOT NULL,
    reason character varying(64) NOT NULL,
    note character varying(500),
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_inventory_movements" PRIMARY KEY (id),
    CONSTRAINT ck_inventory_movements_nonzero CHECK (delta <> 0)
);

CREATE TABLE lead_activities (
    id text NOT NULL,
    branch_id text NOT NULL,
    lead_id text NOT NULL,
    type character varying(64) NOT NULL,
    note character varying(1000) NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    actor_user_id text NOT NULL,
    CONSTRAINT "PK_lead_activities" PRIMARY KEY (id)
);

CREATE TABLE leads (
    id text NOT NULL,
    branch_id text NOT NULL,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    phone character varying(32) NOT NULL,
    email character varying(256),
    source character varying(64) NOT NULL,
    stage character varying(32) NOT NULL,
    trial_at timestamp with time zone,
    follow_up_on date,
    owner_user_id text NOT NULL,
    lost_reason character varying(500),
    converted_member_id text,
    version integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_leads" PRIMARY KEY (id)
);

CREATE TABLE legal_holds (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    reason character varying(500) NOT NULL,
    active boolean NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_legal_holds" PRIMARY KEY (id)
);

CREATE TABLE maintenance_tasks (
    id text NOT NULL,
    branch_id text NOT NULL,
    asset_id text NOT NULL,
    description character varying(500) NOT NULL,
    due_on date NOT NULL,
    status character varying(32) NOT NULL,
    assignee_user_id text,
    completed_at timestamp with time zone,
    version integer NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_maintenance_tasks" PRIMARY KEY (id)
);

CREATE TABLE reconciliation_incidents (
    id text NOT NULL,
    branch_id text NOT NULL,
    detected_at timestamp with time zone NOT NULL,
    category character varying(64) NOT NULL,
    entity_type character varying(64) NOT NULL,
    entity_id character varying(128) NOT NULL,
    details jsonb NOT NULL,
    status character varying(32) NOT NULL,
    resolved_by text,
    resolved_at timestamp with time zone,
    resolution_note character varying(1000),
    CONSTRAINT "PK_reconciliation_incidents" PRIMARY KEY (id)
);

CREATE TABLE renewal_follow_ups (
    id text NOT NULL,
    branch_id text NOT NULL,
    membership_id text NOT NULL,
    status character varying(32) NOT NULL,
    outcome character varying(64) NOT NULL,
    note character varying(1000) NOT NULL,
    follow_up_on date,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    closed_at timestamp with time zone,
    CONSTRAINT "PK_renewal_follow_ups" PRIMARY KEY (id)
);

CREATE TABLE workout_plan_versions (
    id text NOT NULL,
    plan_id text NOT NULL,
    version_no integer NOT NULL,
    content jsonb NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT "PK_workout_plan_versions" PRIMARY KEY (id)
);

CREATE TABLE workout_plans (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    trainer_id text NOT NULL,
    title character varying(200) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_workout_plans" PRIMARY KEY (id)
);

CREATE INDEX "IX_announcements_branch_id_publish_at" ON announcements (branch_id, publish_at);

CREATE INDEX "IX_assessments_branch_id_member_id_assessed_on" ON assessments (branch_id, member_id, assessed_on);

CREATE UNIQUE INDEX "IX_assets_branch_id_asset_tag" ON assets (branch_id, asset_tag);

CREATE INDEX "IX_consents_branch_id_member_id_purpose" ON consents (branch_id, member_id, purpose);

CREATE INDEX "IX_expenses_branch_id_expense_date" ON expenses (branch_id, expense_date);

CREATE UNIQUE INDEX "IX_expenses_reverses_expense_id" ON expenses (reverses_expense_id) WHERE reverses_expense_id IS NOT NULL;

CREATE UNIQUE INDEX "IX_export_artifacts_token_hash" ON export_artifacts (token_hash);

CREATE INDEX "IX_import_previews_branch_id_file_hash" ON import_previews (branch_id, file_hash);

CREATE INDEX "IX_inventory_items_branch_id_name" ON inventory_items (branch_id, name);

CREATE INDEX "IX_inventory_movements_branch_id_item_id_created_at" ON inventory_movements (branch_id, item_id, created_at);

CREATE INDEX "IX_lead_activities_branch_id_lead_id_occurred_at" ON lead_activities (branch_id, lead_id, occurred_at);

CREATE INDEX "IX_leads_branch_id_stage" ON leads (branch_id, stage);

CREATE UNIQUE INDEX "IX_leads_converted_member_id" ON leads (converted_member_id) WHERE converted_member_id IS NOT NULL;

CREATE INDEX "IX_legal_holds_branch_id_member_id_active" ON legal_holds (branch_id, member_id, active);

CREATE INDEX "IX_maintenance_tasks_branch_id_status_due_on" ON maintenance_tasks (branch_id, status, due_on);

CREATE INDEX "IX_reconciliation_incidents_branch_id_status" ON reconciliation_incidents (branch_id, status);

CREATE UNIQUE INDEX "IX_renewal_follow_ups_membership_id" ON renewal_follow_ups (membership_id) WHERE status = 'open';

CREATE UNIQUE INDEX "IX_workout_plan_versions_plan_id_version_no" ON workout_plan_versions (plan_id, version_no);

CREATE INDEX "IX_workout_plans_branch_id_member_id" ON workout_plans (branch_id, member_id);

CREATE TABLE mfa_challenges (
    id text NOT NULL,
    user_id text NOT NULL,
    token_hash character varying(128) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_mfa_challenges" PRIMARY KEY (id)
);

CREATE TABLE mfa_credentials (
    id text NOT NULL,
    user_id text NOT NULL,
    secret_base32 character varying(128) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    verified_at timestamp with time zone,
    CONSTRAINT "PK_mfa_credentials" PRIMARY KEY (id)
);

CREATE TABLE mfa_recovery_codes (
    id text NOT NULL,
    user_id text NOT NULL,
    code_hash character varying(128) NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_mfa_recovery_codes" PRIMARY KEY (id)
);

CREATE UNIQUE INDEX "IX_mfa_challenges_token_hash" ON mfa_challenges (token_hash);

CREATE UNIQUE INDEX "IX_mfa_credentials_user_id" ON mfa_credentials (user_id);

CREATE INDEX "IX_mfa_recovery_codes_user_id_used_at" ON mfa_recovery_codes (user_id, used_at);

CREATE INDEX "IX_members_branch_id_created_at_id" ON members (branch_id, created_at, id);

CREATE INDEX "IX_members_email" ON members USING gin (email gin_trgm_ops);

CREATE INDEX "IX_members_first_name" ON members USING gin (first_name gin_trgm_ops);

CREATE INDEX "IX_members_last_name" ON members USING gin (last_name gin_trgm_ops);

CREATE INDEX "IX_members_member_code" ON members USING gin (member_code gin_trgm_ops);

CREATE INDEX "IX_members_phone" ON members USING gin (phone gin_trgm_ops);

CREATE INDEX "IX_invoices_branch_id_member_id_status" ON invoices (branch_id, member_id, status);

CREATE INDEX "IX_bookings_class_id_status" ON bookings (class_id, status);

ALTER TABLE members ADD search_text text GENERATED ALWAYS AS (first_name || ' ' || last_name || ' ' || member_code || ' ' || COALESCE(phone, '') || ' ' || COALESCE(email, '')) STORED;

CREATE INDEX "IX_payments_branch_id_received_at" ON payments (branch_id, received_at);

CREATE INDEX "IX_members_search_text" ON members USING gin (search_text gin_trgm_ops);

ALTER TABLE classes ADD delivery_mode character varying(32) NOT NULL DEFAULT 'in_person';

ALTER TABLE classes ADD location character varying(200);

ALTER TABLE classes ADD meeting_url character varying(500);

ALTER TABLE classes ADD CONSTRAINT ck_classes_delivery_mode CHECK (delivery_mode IN ('in_person', 'google_meet', 'zoom', 'hybrid'));

ALTER TABLE sessions ADD active_branch_id character varying(64);

RESET search_path;
