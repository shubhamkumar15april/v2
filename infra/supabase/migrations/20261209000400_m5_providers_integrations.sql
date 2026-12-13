-- M5 Phase 4: Payment Providers, Durable Messaging & Reminders, and Accounting Export Profiles.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS provider_connectors (
    branch_id text NOT NULL,
    category character varying(32) NOT NULL,
    provider character varying(64) NOT NULL,
    endpoint_url character varying(500),
    secret_ciphertext text,
    secret_mask character varying(32),
    config_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    enabled boolean NOT NULL DEFAULT false,
    last_verified_at timestamp with time zone,
    last_error character varying(500),
    version integer NOT NULL DEFAULT 1,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_provider_connectors" PRIMARY KEY (branch_id, category),
    CONSTRAINT "FK_provider_connectors_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_provider_connectors_category" CHECK (category IN ('payment', 'messaging', 'accounting'))
);

CREATE TABLE IF NOT EXISTS messaging_consents (
    branch_id text NOT NULL,
    member_id text NOT NULL,
    sms_opt_in boolean NOT NULL DEFAULT false,
    whatsapp_opt_in boolean NOT NULL DEFAULT false,
    email_opt_in boolean NOT NULL DEFAULT false,
    updated_source character varying(64) NOT NULL DEFAULT 'staff',
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_messaging_consents" PRIMARY KEY (branch_id, member_id),
    CONSTRAINT "FK_messaging_consents_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_messaging_consents_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reminder_jobs (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    channel character varying(16) NOT NULL,
    template_key character varying(64) NOT NULL,
    recipient character varying(320) NOT NULL,
    payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    status character varying(32) NOT NULL DEFAULT 'queued',
    attempt_count integer NOT NULL DEFAULT 0,
    max_attempts integer NOT NULL DEFAULT 4,
    next_attempt_at timestamp with time zone NOT NULL DEFAULT now(),
    provider_delivery_id character varying(128),
    last_error character varying(500),
    idempotency_key character varying(128),
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT "PK_reminder_jobs" PRIMARY KEY (id),
    CONSTRAINT "FK_reminder_jobs_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_reminder_jobs_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE,
    CONSTRAINT "CK_reminder_jobs_channel" CHECK (channel IN ('sms', 'whatsapp', 'email'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_reminder_jobs_branch_idempotency"
  ON reminder_jobs (branch_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS "IX_reminder_jobs_due"
  ON reminder_jobs (branch_id, status, next_attempt_at);

CREATE TABLE IF NOT EXISTS payment_webhook_events (
    id text NOT NULL,
    branch_id text NOT NULL,
    provider character varying(64) NOT NULL,
    external_event_id character varying(128) NOT NULL,
    event_type character varying(64) NOT NULL,
    signature_verified boolean NOT NULL,
    invoice_id text,
    payment_id text,
    amount_minor bigint,
    currency character varying(3),
    reconciliation_status character varying(32) NOT NULL,
    payload_summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    received_at timestamp with time zone NOT NULL,
    processed_at timestamp with time zone,
    CONSTRAINT "PK_payment_webhook_events" PRIMARY KEY (id),
    CONSTRAINT "FK_payment_webhooks_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_payment_webhooks_dedup"
  ON payment_webhook_events (branch_id, provider, external_event_id);

REVOKE ALL ON provider_connectors, messaging_consents, reminder_jobs, payment_webhook_events
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  provider_connectors, messaging_consents, reminder_jobs, payment_webhook_events
  TO forge_runtime;

RESET search_path;
