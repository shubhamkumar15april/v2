-- Keys for the public API (docs/architecture/api-platform.md). A key belongs to one branch and carries the scopes its
-- owner chose. Only the SHA-256 of the 256-bit key is stored; the key itself is shown once, when it is made.
--   previous_secret_hash  the key it replaced at the last rotation, accepted until previous_expires_at
--   key_hint              the first characters, so the owner can tell keys apart
-- api_key_usage holds one row per key and UTC day: admitted and refused requests, and the current minute's count. The
-- same row enforces the minute limit and the daily quota, so they hold across every API instance. No functions, no
-- change to existing data.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS api_keys (
    id text NOT NULL,
    branch_id text NOT NULL,
    name character varying(100) NOT NULL,
    key_hint character varying(16) NOT NULL,
    secret_hash character(64) NOT NULL,
    previous_secret_hash character(64),
    previous_expires_at timestamp with time zone,
    scopes text[] NOT NULL DEFAULT '{}',
    requests_per_minute integer NOT NULL,
    requests_per_day integer NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_api_keys" PRIMARY KEY (id),
    CONSTRAINT "FK_api_keys_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_api_keys_limits" CHECK (requests_per_minute > 0 AND requests_per_day > 0),
    CONSTRAINT "CK_api_keys_previous" CHECK ((previous_secret_hash IS NULL) = (previous_expires_at IS NULL))
);

-- Every public request looks its key up by one of these two.
CREATE UNIQUE INDEX IF NOT EXISTS "IX_api_keys_secret_hash" ON api_keys (secret_hash);
CREATE UNIQUE INDEX IF NOT EXISTS "IX_api_keys_previous_secret_hash"
    ON api_keys (previous_secret_hash) WHERE previous_secret_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS api_key_usage (
    api_key_id text NOT NULL,
    day date NOT NULL,
    requests integer NOT NULL DEFAULT 0,
    refused integer NOT NULL DEFAULT 0,
    minute timestamp with time zone NOT NULL,
    minute_requests integer NOT NULL DEFAULT 0,
    CONSTRAINT "PK_api_key_usage" PRIMARY KEY (api_key_id, day),
    CONSTRAINT "FK_api_key_usage_api_keys_api_key_id" FOREIGN KEY (api_key_id) REFERENCES api_keys (id) ON DELETE CASCADE
);

REVOKE ALL ON api_keys, api_key_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON api_keys, api_key_usage TO forge_runtime;

RESET search_path;
