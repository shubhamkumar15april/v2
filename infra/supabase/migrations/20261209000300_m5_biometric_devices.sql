-- M5 Phase 1: TimeWatch iDMS Biometric Gateway, Device Registry, Member Mapping & Replay-Protected Punch Log.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS biometric_connectors (
    branch_id text NOT NULL,
    provider character varying(32) NOT NULL DEFAULT 'timewatch_idms',
    base_url character varying(500) NOT NULL,
    api_key_ciphertext text NOT NULL,
    api_key_mask character varying(32) NOT NULL,
    allow_lan_http boolean NOT NULL DEFAULT false,
    enabled boolean NOT NULL DEFAULT true,
    last_tested_at timestamp with time zone,
    last_error character varying(500),
    version integer NOT NULL DEFAULT 1,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_biometric_connectors" PRIMARY KEY (branch_id),
    CONSTRAINT "FK_biometric_connectors_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS biometric_devices (
    id text NOT NULL,
    branch_id text NOT NULL,
    vendor_device_id integer,
    serial_number character varying(128) NOT NULL,
    device_name character varying(200) NOT NULL,
    device_ip character varying(64),
    status character varying(32) NOT NULL DEFAULT 'Unknown',
    user_count integer NOT NULL DEFAULT 0,
    face_count integer NOT NULL DEFAULT 0,
    finger_count integer NOT NULL DEFAULT 0,
    last_connected_at character varying(64),
    last_log_at character varying(64),
    last_synced_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    version integer NOT NULL DEFAULT 1,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_biometric_devices" PRIMARY KEY (id),
    CONSTRAINT "FK_biometric_devices_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_biometric_devices_branch_serial"
  ON biometric_devices (branch_id, serial_number);

CREATE TABLE IF NOT EXISTS biometric_member_mappings (
    id text NOT NULL,
    branch_id text NOT NULL,
    member_id text NOT NULL,
    device_serial character varying(128) NOT NULL,
    external_user_id character varying(128) NOT NULL,
    card_number character varying(64),
    access_from timestamp with time zone,
    access_to timestamp with time zone,
    sync_status character varying(32) NOT NULL DEFAULT 'pending',
    last_synced_at timestamp with time zone,
    last_error character varying(500),
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_biometric_member_mappings" PRIMARY KEY (id),
    CONSTRAINT "FK_biometric_mappings_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "FK_biometric_mappings_members_member_id" FOREIGN KEY (member_id) REFERENCES members (id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_biometric_mappings_branch_device_user"
  ON biometric_member_mappings (branch_id, device_serial, external_user_id);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_biometric_mappings_branch_member_device"
  ON biometric_member_mappings (branch_id, member_id, device_serial);

CREATE TABLE IF NOT EXISTS biometric_punch_events (
    id text NOT NULL,
    branch_id text NOT NULL,
    device_serial character varying(128) NOT NULL,
    device_name character varying(200),
    external_user_id character varying(128) NOT NULL,
    punch_time_raw character varying(64) NOT NULL,
    punch_at timestamp with time zone NOT NULL,
    inserted_on_raw character varying(64),
    in_out_mode character varying(32),
    verify_mode character varying(64),
    member_id text,
    attendance_id text,
    ingest_status character varying(32) NOT NULL,
    reviewed_by text,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_biometric_punch_events" PRIMARY KEY (id),
    CONSTRAINT "FK_biometric_punches_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "IX_biometric_punches_dedup"
  ON biometric_punch_events (branch_id, device_serial, external_user_id, punch_time_raw);

CREATE INDEX IF NOT EXISTS "IX_biometric_punches_branch_status_created"
  ON biometric_punch_events (branch_id, ingest_status, created_at DESC);

REVOKE ALL ON biometric_connectors, biometric_devices, biometric_member_mappings, biometric_punch_events
  FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  biometric_connectors, biometric_devices, biometric_member_mappings, biometric_punch_events
  TO forge_runtime;

RESET search_path;
