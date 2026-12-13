# Forge operations runbook

## Release and rollback

1. Run CI against a disposable database. For a schema change, verify an encrypted backup before applying the migration.
2. Review the SQL and run `supabase db push --remote --dry-run` against the intended project. Apply the migrations with `supabase db push --remote` after reviewing the target and pending files.
3. Run the **Deploy** workflow (`.github/workflows/deploy-web.yml`, Actions → Deploy → Run workflow): choose `staging` or `production`, tick *apply migrations* only after reviewing the dry run it prints. It verifies, builds, deploys, smoke-tests (`/api/v1/health`, `/login`, 401 on `/api/v1/members`) and rolls the Worker back automatically if the smoke test fails. Manual equivalent: the [Cloudflare deployment guide](supabase-cloudflare.md). One-time setup: create the GitHub environments with the secrets/variables listed at the top of the workflow, and add required reviewers to `production`.
4. Check `/api/health` and `/api/v1/health`. Verify HTTPS sign-in, Owner MFA, branch switching, a booking, a ledger entry, and CSV preview and apply.
5. To roll back by hand, run the Deploy workflow with *rollback_to* set to a Worker version id (`npx wrangler deployments list`). Migrations are never rolled back automatically. If the release fails, review the Worker deployment logs and correlate API failures by `X-Correlation-ID`. Roll the Worker back to the previous known-good version if it can use the current database schema. If the schema is incompatible, hold writes and review a forward fix or an isolated restore before switching traffic.

## Database, maintenance, and reconciliation

- If `/api/health` works and `/api/v1/health` returns `503`, check the Supabase project status, the restricted database role, and Hyperdrive connectivity. For local Node.js, check the CA path and the TLS settings in `FORGE_DATABASE_URL`.
- Inspect the `forge-maintenance` history in Supabase Cron after a maintenance failure. The scheduled function is `forge.run_maintenance()`. Use the database operator connection to run it after the cause is resolved, then confirm that the next scheduled run succeeds.
- Inspect reconciliation results and associated entries in the Forge UI. Preserve the audit trail by using the supported allocation, reversal, and refund actions for accounting corrections.
- The UI lists disconnected integrations in Settings. Verify any integration in an isolated environment before enabling it for staff.

## Credentials and access recovery

- Keep the Supabase secret key, app signing secret, and database credentials in platform secrets or the operator secret store. For a leaked Supabase key, replace it in each consumer, verify the replacement, and retire the leaked key in API Keys.
- Coordinate database password changes with Hyperdrive and the Edge Function. A planned update to an initialized database can use `npm run supabase:setup -- --configure-runtime --configure-import` with the new operator-managed role passwords.
- Add a new MFA key version before switching `FORGE_MFA_KEY_ID`. Keep old keys available while stored credentials reference them. Owners and Managers can enroll MFA in Settings. A user can use a recovery code once; another Owner can reset MFA from **Accounts → Reset MFA** (needs that Owner's password and, if enabled, their own code). That signs the user out everywhere.
- Health assessments are encrypted with `frg_hd1` (Security §6). After the first release with encryption, run `node apps/web/scripts/encrypt-health-data.mjs` (dry run), then `--apply`, to encrypt rows written earlier. The default key id `app` is derived from `FORGE_APP_SECRET`, so **before rotating `FORGE_APP_SECRET`**: add a random 32-byte key to `FORGE_HEALTH_KEYS` (e.g. `{"2027a":"<base64url>"}`), set `FORGE_HEALTH_KEY_ID=2027a` in the Worker and the script environment, deploy, run `node apps/web/scripts/encrypt-health-data.mjs --rekey --apply` while the old app secret is still set, and only then rotate the app secret. Keep every key id that stored rows still reference.
- For a compromised account, disable it from Forge, revoke its sessions, and rotate the credential before restoring access. Use the audit log to identify the affected branch and operations.

## Backup and restore

Use the [encrypted backup commands](supabase-cloudflare.md#verify-and-recover) to create and verify backups and retain privacy tombstones separately. Store the keyring separately from the backup files.

Restore into an empty, migrated rehearsal project. The restore command authenticates the backup and replays later privacy tombstones before committing. Check the ledger totals, Auth sign-in, branch access, and privacy outcomes before switching traffic. Record the backup time, restored data timestamp, recovery duration, and any discrepancies.

## .NET backend (migration in progress)

The .NET services (`apps/api/`) run in front of `/api/v1` during the migration. Status per module: [migration tracker](../migration/MigrationTracker.md). Containers: [compose stack](../../infra/docker/compose.yaml) with [nginx](../../infra/proxy/nginx/forge-docker.conf).

### Database migrations and roles

All commands use the operator connection (`Forge__Database__Migrator`, never the runtime role) through the tools image: `docker compose --env-file infra/docker/.env -f infra/docker/compose.yaml run --rm migrator db <command>`.

| Situation | Command |
| --- | --- |
| Existing Supabase database (created by `supabase db push`) | `db adopt` once: records the baseline as applied without running it. Then `db migrate` |
| Empty database (rehearsal, self-hosted PostgreSQL 17) | `db migrate`: creates the full schema from the baseline plus later migrations |
| Set or rotate role passwords | `db roles` with `FORGE_RUNTIME_PASSWORD`, `FORGE_JOBS_PASSWORD`, `FORGE_IMPORT_ROLE_PASSWORD` (≥ 32 chars). Update the matching connection strings and restart api/worker |
| Inspect | `db status` |

Review pending migrations with `dotnet tool run dotnet-ef migrations script --idempotent -p src/Forge.Infrastructure -s src/Forge.Tools` (from `apps/api/`) before applying them to production.

### Serving a module from .NET and rolling back

1. Set `Forge__Migration__Modules__<Name>=true` for `api` and restart it. Unlisted or disabled modules keep flowing to the Next.js BFF through the YARP fallback.
2. Watch `X-Correlation-ID`-correlated errors in the api logs and the module's status codes for at least a week in staging before production.
3. **Rollback:** set the flag to `false` and restart api. Requests return to the BFF immediately; both backends use the same database and sessions.

### Hangfire maintenance cutover (pg_cron → Hangfire)

1. Confirm the worker is healthy (`/healthz`) and connected as `forge_jobs`.
2. In one window: run `SELECT cron.unschedule('forge-maintenance');` on the database, set `FORGE_HANGFIRE_MAINTENANCE=true`, restart the worker, then trigger `forge-maintenance` once from the dashboard.
3. Verify `forge.job_checkpoints.updated_at` advances every 15 minutes for 24 hours.
4. **Rollback:** set `FORGE_HANGFIRE_MAINTENANCE=false`, restart the worker, then run `SELECT cron.schedule('forge-maintenance','*/15 * * * *','SELECT forge.run_maintenance()');`. An advisory lock prevents overlapping runs if both run briefly.

The dashboard (`/ops/jobs`) is off by default. When enabled it requires an Owner (full) or Manager (read-only) Forge session, and nginx only allows loopback unless you add your operator CIDR.

### Health and diagnostics

| Endpoint | Meaning |
| --- | --- |
| `/api/v1/health` | Contract endpoint: `200 {status, database, timestampUtc}` or `503 service-unavailable` |
| `/healthz` (api, worker) | Process liveness; no database access |
| `/readyz` (api) | Database reachable as `forge_runtime` |

- Logs are compact JSON on stdout with `CorrelationId` (= `X-Correlation-ID` = problem `traceId`), route and SQLSTATE. Request bodies and credentials are never logged.
- Startup fails fast with a message naming the setting (for example `Forge:Supabase:Url must be an absolute http(s) URL…`). Fix the variable and restart.
- With `Forge__Http__TrustProxy=true`, set `Forge__Http__KnownNetworks__0` to the proxy network. Otherwise the api logs a warning because forwarded headers are accepted from any source.

### Keys

- `Forge__AppSecret` must equal the BFF's `FORGE_APP_SECRET` during coexistence: CSRF tokens, pagination cursors and connector-secret encryption depend on it.
- `forge_access` JWT keys (`Forge__AccessTokens__SigningKeys__<kid>`) are used only after the Identity cutover. To rotate, add the new key, switch `ActiveKeyId`, and remove the old key after `LifetimeMinutes`.
- MFA keys follow the BFF rules: add the new version, switch `Forge__Mfa__KeyId`, and keep old versions while envelopes reference them.
