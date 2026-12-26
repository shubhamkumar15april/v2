# Forge on Supabase and Cloudflare

The web UI and API run in one Next.js app. Supabase Auth handles email and password verification. Forge checks role, branch, session lifetime, and Owner MFA on the server. The `forge` database schema is private. Use a fresh Supabase project.

## Set up Supabase

1. Install Node.js 24 LTS and the Supabase CLI. Run `npm ci --prefix apps/web` and copy `apps/web/.env.example` to `apps/web/.env.local`.
2. With Supabase CLI v3, run `supabase login`, `supabase link --project-ref <project-ref>`, `supabase db push --remote --dry-run`, and `supabase db push --remote` from the repository root. For local development, run `supabase start` with Docker. Migrations establish the schema, roles, and 15-minute maintenance job. Confirm `forge-maintenance` is active in Supabase Cron before accepting live traffic.
3. Set `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, and `SUPABASE_SECRET_KEY` in the local file. Local Supabase installations that report an anon key and service-role key can use those in the publishable and secret settings, respectively. In hosted Supabase, disable public signup and anonymous sign-ins. Leave email/password sign-in enabled and set the Site URL to the actual Forge origin. If the project is dedicated to Forge, you can disable the Supabase Data API.
4. Set `FORGE_MIGRATION_DATABASE_URL` to the direct or session-pooler admin URI. Set independently generated `FORGE_RUNTIME_PASSWORD` and `FORGE_IMPORT_ROLE_PASSWORD` values of at least 32 characters. Run `npm run supabase:setup -- --configure-runtime --configure-import`. This configures the roles and prints the 24-hour single-use setup token for an empty database. Use the token on `/setup`. Reissuing a setup token invalidates unused earlier tokens.
5. Set `FORGE_DATABASE_URL` to the restricted `forge_runtime` connection URI for local Next.js. Set `FORGE_APP_SECRET` to 32 random bytes encoded as base64url. Generate it with `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. For production, also set `FORGE_MFA_KEY_ID` to a key name such as `mfa-v1` and `FORGE_MFA_KEYS` to a JSON object mapping that name to a separate 32-byte base64url key. Keep previous key versions available until affected Owners have re-enrolled or their credentials have been re-encrypted.
6. Generate a separate `FORGE_IMPORT_SECRET` for Next.js and the Supabase Edge Function. Set `FORGE_IMPORT_SECRET` and the restricted `FORGE_IMPORT_DATABASE_URL` in the Edge Function secrets. Its database login is `forge_importer`. For a hosted Supabase pooler, use the username `forge_importer.<project-ref>` and a TLS connection. Deploy the function with `supabase functions deploy forge-csv-preview`. Locally, use `supabase functions serve forge-csv-preview --env-file <private-function-env-file>`. In local function containers, use the database alias `db.supabase.internal` (or `db`) with port `5432`. Do not use the container name `supabase_db_forge`: the edge runtime's DNS resolver rejects underscores in hostnames, so the function fails with `ENOTFOUND`.

The runtime role covers application operations. The import role can only validate preview scope and prepare a preview. The admin database URI, database role passwords, and backup keys belong in operator tooling. Set production secrets through the platform secret controls.

For Node.js connections to a hosted database, download Supabase’s CA certificate in **Database Settings → SSL Configuration** and use `sslmode=verify-full` and `sslrootcert` with the absolute certificate path in the connection URI. URL-encode the password and certificate path when they contain special characters. Hyperdrive manages the Worker’s separate origin connection. [Supabase TLS setup](https://supabase.com/docs/guides/platform/ssl-enforcement)

## Build and deploy the Worker

1. Create a [Hyperdrive configuration for Supabase](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/supabase/) using the `forge_runtime` login, and disable Hyperdrive query caching. Copy the configuration ID to `FORGE_HYPERDRIVE_ID` in the shell used for deployment.
2. Run `npm run cf:build` and `npm run cf:verify` at the repository root. Set `NEXT_PUBLIC_FORGE_MODE=server` for the build. The Forge build command clears OpenNext’s compiled dotenv values. The release and preview commands check that environment variables come from runtime bindings. OpenNext recommends Linux or WSL for Windows users.
3. Set Worker secrets for `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `FORGE_APP_SECRET`, `FORGE_IMPORT_SECRET`, and the production MFA key settings. Run `npm run cf:deploy` from the same environment. The deploy script attaches Hyperdrive and deploys the built artifact. Run `npm run cf:build` again after changing client code or build-time variables.
4. Check `/api/health`, `/api/v1/health`, `/setup`, and `/login`. Verify sign-in, branch isolation, enrollment, a class booking, payment allocation and refund, CSV preview and apply, and a privacy download on the Worker. Check Worker CPU time and Supabase database usage on representative data before enabling production traffic. The Worker’s Free plan has a 10 ms per-request CPU limit and Supabase Free has 500 MB of database space. [Cloudflare limits](https://developers.cloudflare.com/workers/platform/limits/), [Supabase pricing](https://supabase.com/pricing)

For local Workers preview, put the Worker settings from step 3 and the restricted `FORGE_DATABASE_URL` in `apps/web/.dev.vars`, then run `npm run cf:preview`. Keep operator and recovery variables in the operator environment.

### Five-minute timer

`wrangler.jsonc` gives the Worker a Cron Trigger (`*/5 * * * *`), so every deployment starts it. It sends due messages, fetches door punches and asks Razorpay about refunds still on their way for each branch whose connection is switched on, and in the first run of each hour renews the memberships set to renew by themselves (`apps/web/worker/scheduled.ts` → `/api/internal/jobs` → `server/features/scheduled-jobs.ts`). It needs no extra secret: the Worker signs its own call with `FORGE_APP_SECRET`, and the edge answers 404 to that address from outside.

- After a deployment, open the Worker's **Settings → Triggers → Cron Events** and confirm that a run succeeded. A run that found nothing to do costs one database query.
- To stop it, set `"crons": []` and deploy. Removing the `triggers` block leaves the old schedule in place.
- `npm run dev` and the static export have no timer. There, use the buttons on Messages and Door punches.
- The Free plan's 10 ms CPU limit also applies to these runs.

## Verify and recover

Run `npm --prefix apps/web run lint`, `npm --prefix apps/web run typecheck`, and `npm --prefix apps/web test`. For browser acceptance, run the Next.js server on `127.0.0.1:3005` against a disposable Supabase project, set `FORGE_E2E_SETUP_TOKEN` to its token, and run `npm run test:e2e:server` (the framework lives in `tests/e2e`; see its README). Build separately with `NEXT_PUBLIC_FORGE_MODE=demo` before running the demo suite (`npm run test:e2e`).

Install PostgreSQL client tools for the target server major version. Set `FORGE_BACKUP_KEY_ID` and `FORGE_BACKUP_KEYS` in the operator environment. The keyring maps an ID to a 32-byte base64url key. Keep the keyring and MFA keys recoverable separately from the backup files.

| Operation | Command |
| --- | --- |
| Capture encrypted Forge and Supabase Auth data | `npm --prefix apps/web run backup -- create forge.bak` |
| Capture the separate privacy tombstones | `npm --prefix apps/web run backup -- tombstones tombstones.bak` |
| Authenticate and checksum a backup | `npm --prefix apps/web run backup -- verify forge.bak` |
| Restore into an empty, migrated rehearsal project | `npm --prefix apps/web run backup -- restore forge.bak tombstones.bak` |

Set `FORGE_RESTORE_DATABASE_URL` to the rehearsal project’s operator connection. Keep user traffic disabled during the restore. The restore verifies both envelopes and replays the independently retained privacy actions in the same transaction as the data load. Configuration, role credentials, and signing keys come from the target project. Restored users sign in again. Compare ledger totals and confirm anonymized records and retired assessments before switching traffic. Supabase recommends keeping logical, off-site backups for Free projects. [Supabase backup guide](https://supabase.com/docs/guides/platform/backups)
