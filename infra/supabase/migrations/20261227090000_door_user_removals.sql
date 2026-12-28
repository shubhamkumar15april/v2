-- Door users that still have to be taken off a device (services/door-access.ts, DoorAccessTask in .NET). Deleting a
-- member deletes the mapping that knew where the person was enrolled, so the device user is written here in the same
-- transaction; the row goes away once the gateway confirms the removal. Before this, a gateway that was offline at that
-- moment left the person able to open the door and nobody knowing. Only the device and its user id are kept, no name.
-- No functions, no change to existing data.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS biometric_user_removals (
    branch_id text NOT NULL,
    device_serial character varying(128) NOT NULL,
    external_user_id character varying(128) NOT NULL,
    attempts integer NOT NULL DEFAULT 0,
    next_attempt_at timestamp with time zone NOT NULL,
    last_error character varying(500),
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_biometric_user_removals" PRIMARY KEY (branch_id, device_serial, external_user_id),
    CONSTRAINT "FK_biometric_user_removals_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE
);

REVOKE ALL ON biometric_user_removals FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON biometric_user_removals TO forge_runtime;

RESET search_path;
