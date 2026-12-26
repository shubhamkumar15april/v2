# Database and background jobs

Schema adoption by EF Core, measured query/index work, and the pg_cron → Hangfire plan.

Sections: Database migration plan · Database optimization plan · Hangfire migration plan.

## Database migration plan

> **Status (2026-12-13):** §2 neutralisation and §3 steps 1–2 done (baseline embeds `infra/supabase/migrations`), insert-only guard done; EF maps 2 tables. §4 data move and the .NET `FRGBKP01` tool not started.

**Principle:** the database schema is a working, constraint-rich asset. Adopt it, don't redesign it. EF Core is layered on top of the existing schema (database-first), and the data never needs transformation except for password hashes and the Supabase-specific objects.

### 1. Target

| Item | Target |
| --- | --- |
| Engine | PostgreSQL **17** (current Supabase local config is 17, so no major-version jump) |
| Hosting | Container in dev and CI. Prod: managed PG 17 (RDS/Azure Flexible/Cloud SQL/Supabase-as-plain-Postgres) or a VM with streaming replica + PITR (pgBackRest/WAL-G) |
| Schemas | `forge` (business, unchanged), `hangfire` (job storage), `extensions` (pg_trgm, btree_gist, kept for index opclass references such as `extensions.gin_trgm_ops`) |
| Roles | `forge_migrator` (DDL), `forge_runtime` (API), `forge_importer` (CSV preview), `forge_jobs` (worker; runtime grants + maintenance routines + `hangfire` schema owner) |
| Access | Npgsql 10 `NpgsqlDataSource` per role. Pool sizing via config (current defaults: 15, or 6 behind a session pooler). Command timeout 15 s (`FORGE_DB_QUERY_TIMEOUT_MS`) |

### 2. Supabase-specific objects to neutralize

| Object | Where | Action |
| --- | --- | --- |
| `REFERENCES auth.users(id)` on `users.auth_user_id` | `…0200_server_auth.sql` | Drop the FK at Supabase exit. Keep the column (nullable) for traceability, then drop it in a later cleanup migration |
| `forge.provisioned_auth_user()` reads `auth.users` | `…0200_server_auth.sql` | Replace with a local lookup (or drop it) when Identity moves |
| `forge.auth_erasure_tasks` (delete Supabase auth users) | `…0100_security_hardening.sql` | Becomes a local user-scrub job. Table kept for queue and audit |
| Roles `anon`, `authenticated` in REVOKE statements | several migrations | Baseline for vanilla PG: create them as `NOLOGIN` placeholder roles (keeps the scripts valid) or strip the statements. **Choose: create placeholders** (zero script edits) |
| `CREATE EXTENSION … WITH SCHEMA extensions` | `…0100_forge_schema.sql` | `CREATE SCHEMA IF NOT EXISTS extensions` first in the baseline |
| `pg_cron` + `cron.schedule('forge-maintenance')` | `…0700_schedule_jobs.sql` | `cron.unschedule('forge-maintenance')` at Hangfire cutover. Omit pg_cron from the vanilla baseline |
| `sessions.auth_session_id` | identity | Nullable after the Identity cutover |

### 3. EF Core adoption (database-first, then code-first evolution)

1. **Baseline scripts** _(implemented)_: `infra/supabase/migrations/*.sql` are embedded into Forge.Infrastructure at build time (single source of truth during coexistence) and preceded by `Persistence/Baseline/000_vanilla_postgres_compat.sql` (placeholder `anon`/`authenticated` roles, an `auth.users` stand-in). The pg_cron script is excluded.
2. **Baseline migration** _(implemented)_: EF migration `ForgeBaseline` executes those scripts in order. For **existing** databases, insert the `__EFMigrationsHistory` row for `0001_Baseline` (one-time `Forge.Tools db adopt`) instead of executing it.
3. **Model**: scaffold with `dotnet ef dbcontext scaffold` as a starting point only, then hand-curate configurations per module (`IEntityTypeConfiguration<T>`). Keep table and column names (snake_case via explicit mapping or `EFCore.NamingConventions`).
4. **Types**: `text` IDs with prefixes → strongly typed IDs (`MemberId`) via value converters. `date` → NodaTime `LocalDate`. `timestamptz` → `Instant`. `bigint` minor units → `long`. `jsonb` → `JsonDocument` or owned JSON (EF 10 complex types / `ToJson`). Enums stored as varchar → string converters with the **current literal values**.
5. **Concurrency**: `version` columns → `[ConcurrencyCheck]`/`IsConcurrencyToken()`, which matches ETag/If-Match semantics.
6. **Append-only tables** (`payments`, `payment_allocations`, `refunds`, `expenses`, `inventory_movements`, `lead_activities`, `membership_events`, `audit_events`, `privacy_action_tombstones`): mark as insert-only (an interceptor rejects Modified/Deleted). DB grants stay the final guard.
7. **Future migrations**: EF Core migrations generated from the model, **reviewed as SQL** (`dotnet ef migrations script --idempotent`) and applied by a migration job (`Forge.Tools db migrate`) as `forge_migrator`, never by the API at startup.
8. **PL/pgSQL routines and constraints** stay as SQL. Changes go through `migrationBuilder.Sql()` with versioned `.sql` files under `Persistence/Sql/`.

### 4. Data movement (Supabase → standalone PostgreSQL 17)

Performed in **Phase 6**, after Identity runs on .NET and no request depends on Supabase Auth.

1. **Pre-copy password hashes**: `UPDATE forge.users u SET password_hash = a.encrypted_password, password_hash_alg = 'bcrypt-supabase' FROM auth.users a WHERE a.id = u.auth_user_id;` (run on Supabase, inside `forge` schema data).
2. **Freeze writes** (maintenance page via nginx, or API read-only flag). Expected window: minutes (a gym-scale DB is small; Supabase Free limit is 500 MB).
3. `pg_dump --schema=forge --format=custom` (+ `extensions` objects) → `pg_restore` into the target PG 17 that has the baseline roles. Use `--no-owner --role=forge_migrator`, then re-apply grants.
4. Run `0002_SupabaseExit` migration (drop the `auth.users` FK, replace `provisioned_auth_user`, make `auth_session_id` nullable).
5. **Verify**: row counts per table, ledger totals (`reconcile_ledgers` produces no new incidents), sequences (`invoice_sequences`, `member_sequences`), sample logins (bcrypt fallback), constraint validation (`ALTER TABLE … VALIDATE CONSTRAINT`).
6. Switch the connection strings, then unfreeze. Keep Supabase **read-only for 30 days** as a rollback source.
7. After 30 days: decommission Supabase and archive `supabase/`.

**Encrypted backups**: `Forge.Tools backup` reimplements `FRGBKP01` (magic, metadata JSON with `KeyId`, AES-256-GCM, SHA-256 checksum) so existing backups stay restorable. Verify by restoring a backup produced by `apps/web/scripts/backup.mjs` with the .NET tool in CI.

### 5. Performance and indexing

- Keep the existing indexes (trigram `members.search_text`, `users` display_name/email GIN, `invoices(branch_id,member_id,status)`, `bookings(class_id,status)`, `payments(branch_id,received_at)`).
- EF: `AsNoTracking()` on all reads, `AsSplitQuery()` where includes explode, compiled queries for check-in, member search and session validation. Use `ExecuteUpdate`/`ExecuteDelete` for set operations on mutable tables only.
- Run `EXPLAIN (ANALYZE, BUFFERS)` on the A10.1 dataset for the top 20 queries before each wave sign-off.
- `pg_stat_statements` enabled in staging and prod. Slow-query log at 250 ms.

### 6. Testing

- `Forge.IntegrationTests` (`Database/`) with Testcontainers PG 17: the baseline applies cleanly on vanilla PG. Grants are verified (UPDATE on `payments` as `forge_runtime` must fail). Constraints are verified (`end_date ≥ start_date`, freeze EXCLUDE). Routines are verified (`run_membership_lifecycle` with a frozen-clock fixture).
- **Schema drift check** in CI: `pg_dump --schema-only` of (baseline + EF migrations) compared with the committed snapshot.

---

## Database optimization plan

> **Status (2026-12-13):** D1/D2 migration written and tested, **not applied** (operator). D3 done. D4 open (low priority). D5–D7 need no action.

All numbers below were measured on PostgreSQL 17 with the real schema (`infra/supabase/migrations`) unless marked as an estimate. Benchmark: 20,000 seeded members, then 5,000 more per run, on a local Docker container (laptop). Absolute times will differ in production; the ratios are what matter.

### 1. Findings

| # | Finding | Evidence | Impact |
| --- | --- | --- | --- |
| D1 | **Duplicate and unused trigram indexes on `members`.** `first_name`, `last_name`, `email`, `phone`, `member_code` each have **two identical** GIN trigram indexes (`ix_members_*_trgm` and `IX_members_*`) | Schema lines 515–523 and 835–845. Every member search predicate in the BFF uses `search_text ILIKE` (members, leads, billing, classes); no query uses `ILIKE` on those columns | 10 GIN indexes maintained on every member insert/update; ~35 MB at 20k members (≈ 78% of member index storage) on a database whose free tier caps at 500 MB |
| D2 | **Duplicate-phone check uses a trigram index for equality.** The unique B-tree `(branch_id, phone)` is partial (`allow_duplicate_phone = false`) and the query does not repeat that predicate, so the planner falls back to GIN | `EXPLAIN ANALYZE`: Bitmap Index Scan on `IX_members_phone`, 11.7 ms | Runs on every member create/update with a phone |
| D3 | **Biometric punch ingestion is N+1.** Per punch: mapping lookup, `reconcile_member`, `member_access_status`, previous check-in, insert, and for admitted punches attendance insert + update: 5–7 queries | `features/biometrics.ts` `ingestPunches` | A 200-punch pull ≈ 1,280 queries in one transaction; slow, and costly on Workers/Hyperdrive |
| D4 | Retention purge writes one tombstone and one audit row per member in a loop (≤ 500) | `features/privacy.ts` `confirmDelete` | Bounded; low priority |
| D5 | Every authenticated request runs the session query; the sliding-expiry `UPDATE` is throttled to once per 60 s per session | `identity/session.ts` | Already optimised. The remaining lever is fewer requests (API C1/C2) |
| D6 | The maintenance job reconciles only "dirty" branches (checkpointed) | `run_maintenance()` | Already optimised |
| D7 | Waitlist promotion, reminder dispatch and anonymisation loops | Bounded or inherently per item (outbound HTTP) | No action |

### 2. Changes

#### D1 + D2: member index cleanup (**implemented**)

Migration `infra/supabase/migrations/20261213000100_member_index_cleanup.sql`:

- Drops the 10 per-column trigram indexes (5 exact duplicates plus their unused twins).
- Adds `IX_members_branch_id_phone_lookup (branch_id, phone) WHERE phone IS NOT NULL` for the duplicate-phone check.
- Keeps `IX_members_search_text` (the index the search predicate can use) and every unique/partial index that enforces rules.

Measured effect:

| Measure | Before | After |
| --- | --- | --- |
| Insert 5,000 members | 1.38–1.75 s | 0.74 s (≈ −50%) |
| Update 5,000 members | 0.92–1.22 s | 0.46–0.66 s (≈ −50%) |
| Duplicate-phone check | 11.7 ms (GIN) | 0.23 ms (B-tree) |
| Member search plan | PK scan + filter | unchanged |
| Member index storage (20k rows) | ~45 MB | ~10 MB + 1.9 MB new B-tree |

Rollout: `supabase db push --remote --dry-run`, then `supabase db push --remote`. Dropping an index takes a brief exclusive lock on `members` (milliseconds at gym scale). Rollback: recreate the indexes (statements in the migration header). The .NET baseline picks the file up automatically for new databases.

#### D3: batch the punch ingestion loop (**next, needs a behavioral test first**)

Behavior-preserving changes, verified safe by reading the routines (`member_access_status` reads only `members` and `memberships`; `reconcile_member` touches only memberships, freezes and events, never `attendance`):

1. Load all mappings for the batch in one query (`WHERE (device_serial, external_user_id) IN (…)`).
2. Call `reconcile_member` once per distinct member (the day is constant within a run).
3. Memoise `member_access_status` per (member, punch day).
4. Keep the per-punch "previous check-in" lookup: the cooldown rule depends on attendance inserted earlier in the same loop.

Estimate for 200 punches from 60 members, 70% admitted: ≈ 1,280 → ≈ 800 queries (−37%). Precondition: a Vitest behavioral test of `ingestPunches` with a recording fake database, because the existing tests cover only the classifier.

#### D4: set-based tombstones (low priority)

Replace the per-member loop with `INSERT … SELECT` for tombstones and one audit row per member via `unnest`. Saves ≤ 1,000 round trips on the rare purge.

### 3. Rules going forward

- Every new index needs a query in `apps/web/src/server` (or a .NET module) that uses it, proven with `EXPLAIN ANALYZE` on the A10.1 dataset.
- Partial unique indexes enforce rules; do not rely on them for lookups unless the query repeats the predicate.
- No per-row queries inside loops over user-supplied or device-supplied lists; batch with arrays (`= ANY($1)`, `unnest`).
- Keep the per-request query budget: 1 session query + the operation's queries. Aggregated reads (Api C1/C2) reduce the session-query multiplier.

### 4. Estimated database load reduction

These are estimates with stated assumptions; there is no production traffic data in the repository.

| Flow | Before | After | Basis |
| --- | --- | --- | --- |
| Overview load | 7 session queries + 7 operation query sets | 1 + 1 | C1 |
| Member detail mount (manager) | 6 + 6 | 1 + 1 | C2 |
| Member writes | 11 GIN + B-tree maintenance | 1 GIN + B-trees | D1 (measured −50% write time) |
| Biometric pull (200 punches) | ~1,280 queries | ~800 | D3 |

Assuming a desk-heavy day where overview and member screens make up about half of all API requests, the session/auth queries for those screens drop by about 80%, and **total database round trips drop by roughly 30–40%**. Treat this as an estimate to confirm with `pg_stat_statements` after rollout.

---

## Hangfire migration plan

> **Status (2026-12-15):** Storage, worker host, secured dashboard and `MaintenanceJob` (off by default) done and tested. Reminder dispatch, door-punch fetch and auth erasure run as recurring tasks (`forge-reminder-dispatch` and `forge-punch-fetch` every 5 min on queue `integrations`, `forge-auth-erasure` every 10 min on queue `privacy`), each advisory-locked and off until `Forge:Jobs:Recurring:<id>:Enabled=true`; the endpoint and the inline erasure keep working, so turning them on changes nothing for users. Until the worker is deployed, a Cloudflare Cron Trigger runs the first two in the BFF (2026-12-24, `server/features/scheduled-jobs.ts`). pg_cron cutover not done.

### 1. Inventory of current background work

| Current mechanism | What it does | Trigger today | Target Hangfire job | Type |
| --- | --- | --- | --- | --- |
| `pg_cron` `forge-maintenance` `*/15 * * * *` → `forge.run_maintenance()` | Membership lifecycle (activate/freeze/resume/cancel/expire), per-branch dirty-check, then `reconcile_ledgers`, checkpoints, `job_runs`; **also** scrubs expired `export_artifacts` snapshots and deletes expired `idempotency_records` | DB scheduler | `MaintenanceJob` (calls the routine unchanged) | **Recurring**, `*/15 * * * *` UTC |
| `reminder_jobs` table + `POST /integrations/reminders/dispatch` | Sends due SMS/WhatsApp/email reminders with exponential backoff and consent check | Cloudflare Cron Trigger every 5 min (messages under 24 h old), and by hand | `forge-reminder-dispatch` | **Recurring**, `*/5 * * * *` UTC, off until the worker is deployed |
| `POST /integrations/biometrics/punches/ingest` | Fetches door punches and turns them into check-ins or reviews | Cloudflare Cron Trigger every 5 min (yesterday and today), and by hand | `forge-punch-fetch` | **Recurring**, `*/5 * * * *` UTC, off until the worker is deployed |
| `POST /renewals/auto-run` | Renews and invoices memberships set to renew by themselves; nothing is charged | Cloudflare Cron Trigger, first run of each hour, and by hand | `forge-auto-renew` | **Recurring**, hourly, off until the worker is deployed |
| `payment_refund_requests` waiting for an answer (`refunds.ts`) | Asks Razorpay about refunds still on their way and records the finished ones, closed branches too | Cloudflare Cron Trigger every 5 min | `forge-refund-check` | **Recurring**, `*/5 * * * *` UTC, off until the worker is deployed |
| `auth_erasure_tasks` processed inline on anonymize/delete (`members.ts`) | Queues the Supabase auth user ID, calls `deleteUser`, deletes the task row on success; a failed task stays queued | Inline in the request | `AuthErasureJob` (until Supabase exit; afterwards a local credential scrub) | Fire-and-forget after commit, automatic retry (10 attempts, backoff) |
| `POST /admin/reconciliation-incidents/run` | On-demand ledger reconciliation | Manual | Endpoint stays synchronous (fast). Can enqueue `ReconcileBranchJob` if over 5 s | On demand |
| Biometrics `devices/{serial}/commands` (`pull-logs`), `devices/sync`, `reconcile-all`, `mappings/{id}/resync` | Calls iDMS | Manual | Endpoint keeps its synchronous contract. Long operations run as `BiometricPullJob` / `BiometricReconcileJob` **only if** they exceed the request timeout (a feature flag decides) | On demand |
| Payment webhooks | Store event, verify, reconcile invoice | Inbound HTTP | Stays inline (must answer the provider). Optionally enqueue post-processing | — |
| Privacy export artifacts (`export_artifacts`) | Generated on request; token download; expiry handled by `run_maintenance()` | Manual | Generation stays inline. Expiry remains inside `MaintenanceJob` (no new job) | — |
| `reminder_jobs` retry state | `attempt_count`, `max_attempts` (default 4), `next_attempt_at` | — | Business retry state stays in the table; Hangfire retries only infrastructure faults | — |

There are no message brokers or queues to migrate. The three DB-table queues remain the source of truth, and Hangfire only executes them.

### 2. Topology

- **Storage**: `Hangfire.PostgreSql`, schema `hangfire`, same PG 17 cluster, role `forge_jobs`. No Redis.
- **Server**: `Forge.Worker` (separate container, scalable to more than one replica). Queues: `critical` (maintenance), `default`, `integrations` (outbound HTTP; limited worker count to protect providers), `privacy`.
- **Client**: `Forge.Api` only **enqueues** jobs (`IBackgroundJobClient` behind an `IJobScheduler`). The API runs no Hangfire server. _Not built yet: the unused scheduler and API-side Hangfire client were removed on 2026-12-13; add them with the first module that enqueues work._
- **Dashboard**: hosted by `Forge.Worker` at `/ops/jobs`, read-only for `management`, full access for `owners` (custom `IDashboardAuthorizationFilter` validating the Forge session). It is exposed only on the internal network or behind nginx with an IP allowlist. Disabled in prod by default.

### 3. Job design rules

1. **Idempotent and re-entrant**: every job can run twice safely (Hangfire is at-least-once).
2. **Single-flight** for maintenance: `[DisableConcurrentExecution(timeoutInSeconds: 600)]` plus `pg_try_advisory_lock(hashtext('forge-maintenance'))` inside the job (protects against a stray pg_cron run during cutover).
3. **Small arguments**: pass IDs, never entities or secrets. Secrets are loaded and decrypted inside the job.
4. **Scoped DI**: each job resolves a fresh `DbContext`. Jobs set `ICurrentBranch` explicitly and use the system actor for audit (`actor_role='system'`, matching `audit()` with a null actor).
5. **Retries**: `[AutomaticRetry(Attempts = n, OnAttemptsExceeded = AttemptsExceededAction.Fail)]`. Business backoff for reminders stays in `reminder_jobs.next_attempt_at` / `attempt_count` / `max_attempts` (port `computeRetryBackoffSeconds` exactly). Hangfire retries are only for infrastructure faults.
6. **Enqueue after commit**: use `IJobScheduler.EnqueueAfterCommit()` (hooked to the EF transaction) so jobs never see uncommitted data.
7. **Observability**: Serilog context `JobId`, `JobType`, `BranchId`. OpenTelemetry spans (`Hangfire` instrumentation). Metrics: duration, failures, queue length. Alert when `forge-maintenance` has not succeeded for 45 min (3 missed runs).
8. **Time**: cron expressions in UTC. Business logic uses branch timezone via `GymCalendar` (as the routines do today).

### 4. Cutover of `forge-maintenance` (no double-run, no gap)

1. Deploy `Forge.Worker` with `MaintenanceJob` registered but **paused** (`Forge:Jobs:Maintenance:Enabled=false`).
2. In one change window: run `SELECT cron.unschedule('forge-maintenance');` on the database, set the flag to `true`, and trigger one run manually from the dashboard.
3. Verify `job_runs`/`job_checkpoints` advance every 15 min for 24 h. Compare membership state transitions against the previous day's pattern.
4. Rollback: disable the flag, then `SELECT cron.schedule('forge-maintenance','*/15 * * * *','SELECT forge.run_maintenance()');`.
5. The advisory lock in the job makes accidental overlap harmless.

### 5. Phase 2 (optional, later): port maintenance logic to C#

Port `run_membership_lifecycle` and `reconcile_ledgers` to C# only if there is a reason (testability, cross-module events). Run the C# version in **shadow mode** on a restored copy, diffing `membership_events` and `reconciliation_incidents`, for at least 2 weeks before switching.
