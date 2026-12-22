-- Media (ADR 0006): Bunny Stream libraries per branch, exercise videos and on-demand classes.
-- Served by the .NET Media module only (Forge:Migration:Modules:Media); the BFF does not read these tables.
-- Keys are stored encrypted (same envelope as provider_connectors secrets); the webhook token only as its SHA-256.
SET search_path TO forge, extensions, public;

CREATE TABLE IF NOT EXISTS media_libraries (
    branch_id text NOT NULL,
    library_id character varying(32) NOT NULL,
    cdn_hostname character varying(253),
    api_key_ciphertext text NOT NULL,
    api_key_mask character varying(32) NOT NULL,
    token_key_ciphertext text NOT NULL,
    token_key_mask character varying(32) NOT NULL,
    collection_id character varying(64),
    webhook_token_hash character varying(64),
    enabled boolean NOT NULL DEFAULT false,
    version integer NOT NULL DEFAULT 1,
    updated_by text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_media_libraries" PRIMARY KEY (branch_id),
    CONSTRAINT "FK_media_libraries_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_media_libraries_library_id" CHECK (library_id ~ '^[0-9]{1,20}$')
);

-- Webhook lookup: POST /webhooks/media/{token} → WHERE webhook_token_hash = sha256(token).
CREATE UNIQUE INDEX IF NOT EXISTS "IX_media_libraries_webhook_token_hash"
  ON media_libraries (webhook_token_hash)
  WHERE webhook_token_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS media_videos (
    id text NOT NULL,
    branch_id text NOT NULL,
    bunny_video_id character varying(64) NOT NULL,
    title character varying(160) NOT NULL,
    kind character varying(16) NOT NULL,
    visibility character varying(16) NOT NULL DEFAULT 'staff',
    status character varying(16) NOT NULL DEFAULT 'created',
    duration_seconds integer,
    thumbnail_url character varying(500),
    version integer NOT NULL DEFAULT 1,
    created_by text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT "PK_media_videos" PRIMARY KEY (id),
    CONSTRAINT "FK_media_videos_branches_branch_id" FOREIGN KEY (branch_id) REFERENCES branches (id) ON DELETE CASCADE,
    CONSTRAINT "CK_media_videos_kind" CHECK (kind IN ('exercise', 'class')),
    CONSTRAINT "CK_media_videos_visibility" CHECK (visibility IN ('staff', 'members')),
    CONSTRAINT "CK_media_videos_status" CHECK (status IN ('created', 'processing', 'ready', 'failed')),
    CONSTRAINT "CK_media_videos_duration" CHECK (duration_seconds IS NULL OR duration_seconds >= 0)
);

-- Webhook and refresh lookups (branch_id, bunny_video_id); also serves the branch-scoped list.
CREATE UNIQUE INDEX IF NOT EXISTS "IX_media_videos_branch_bunny_video"
  ON media_videos (branch_id, bunny_video_id);

REVOKE ALL ON media_libraries, media_videos FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON media_libraries, media_videos TO forge_runtime;

RESET search_path;
