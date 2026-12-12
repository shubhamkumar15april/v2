# Hangfire migration plan

## 1. Inventory of current background work

| Current mechanism | What it does | Trigger today | Target Hangfire job | Type |
| --- | --- | --- | --- | --- |
| `pg_cron` `forge-maintenance` `*/15 * * * *` → `forge.run_maintenance()` | Membership lifecycle (activate/freeze/resume/cancel/expire), per-branch dirty-check, then `reconcile_ledgers`, checkpoints, `job_runs`; **also** scrubs expired `export_artifacts` snapshots and deletes expired `idempotency_records` | DB scheduler | `MaintenanceJob` (calls the routine unchanged) | **Recurring**, `*/15 * * * *` UTC |
| `reminder_jobs` table + `POST /integrations/reminders/dispatch` | Sends due SMS/WhatsApp/email reminders with exponential backoff and consent check | Manual (management calls endpoint) | `ReminderDispatchJob` | **Fire-and-forget** from the endpoint. Optional recurring, **disabled by default** to preserve behavior |
| `auth_erasure_tasks` processed inline on anonymize/delete (`members.ts`) | Queues the Supabase auth user ID, calls `deleteUser`, deletes the task row on success; a failed task stays queued | Inline in the request | `AuthErasureJob` (until Supabase exit; afterwards a local credential scrub) | Fire-and-forget after commit, automatic retry (10 attempts, backoff) |
| `POST /admin/reconciliation-incidents/run` | On-demand ledger reconciliation | Manual | Endpoint stays synchronous (fast). Can enqueue `ReconcileBranchJob` if over 5 s | On demand |
| Biometrics `pull-logs`, `devices/sync`, `reconcile-all`, `mappings/{id}/resync` | Calls iDMS, ingests punches | Manual | Endpoint keeps its synchronous contract. Long operations run as `BiometricPullJob` / `BiometricReconcileJob` **only if** they exceed the request timeout (a feature flag decides) | On demand |
| Payment webhooks | Store event, verify, reconcile invoice | Inbound HTTP | Stays inline (must answer the provider). Optionally enqueue post-processing | — |
| Privacy export artifacts (`export_artifacts`) | Generated on request; token download; expiry handled by `run_maintenance()` | Manual | Generation stays inline. Expiry remains inside `MaintenanceJob` (no new job) | — |
| `reminder_jobs` retry state | `attempt_count`, `max_attempts` (default 4), `next_attempt_at` | — | Business retry state stays in the table; Hangfire retries only infrastructure faults | — |

There are no message brokers or queues to migrate. The three DB-table queues remain the source of truth, and Hangfire only executes them.

## 2. Topology

- **Storage**: `Hangfire.PostgreSql`, schema `hangfire`, same PG 17 cluster, role `forge_jobs`. No Redis.
- **Server**: `Forge.Worker` (separate container, scalable to more than one replica). Queues: `critical` (maintenance), `default`, `integrations` (outbound HTTP; limited worker count to protect providers), `privacy`.
- **Client**: `Forge.Api` only **enqueues** jobs (`IBackgroundJobClient` behind `IJobScheduler`). The API runs no Hangfire server.
- **Dashboard**: hosted by `Forge.Worker` at `/ops/jobs`, read-only for `management`, full access for `owners` (custom `IDashboardAuthorizationFilter` validating the Forge session). It is exposed only on the internal network or behind nginx with an IP allowlist. Disabled in prod by default.

## 3. Job design rules

1. **Idempotent and re-entrant**: every job can run twice safely (Hangfire is at-least-once).
2. **Single-flight** for maintenance: `[DisableConcurrentExecution(timeoutInSeconds: 600)]` plus `pg_try_advisory_lock(hashtext('forge-maintenance'))` inside the job (protects against a stray pg_cron run during cutover).
3. **Small arguments**: pass IDs, never entities or secrets. Secrets are loaded and decrypted inside the job.
4. **Scoped DI**: each job resolves a fresh `DbContext`. Jobs set `ICurrentBranch` explicitly and use the system actor for audit (`actor_role='system'`, matching `audit()` with a null actor).
5. **Retries**: `[AutomaticRetry(Attempts = n, OnAttemptsExceeded = AttemptsExceededAction.Fail)]`. Business backoff for reminders stays in `reminder_jobs.next_attempt_at` / `attempt_count` / `max_attempts` (port `computeRetryBackoffSeconds` exactly). Hangfire retries are only for infrastructure faults.
6. **Enqueue after commit**: use `IJobScheduler.EnqueueAfterCommit()` (hooked to the EF transaction) so jobs never see uncommitted data.
7. **Observability**: Serilog context `JobId`, `JobType`, `BranchId`. OpenTelemetry spans (`Hangfire` instrumentation). Metrics: duration, failures, queue length. Alert when `forge-maintenance` has not succeeded for 45 min (3 missed runs).
8. **Time**: cron expressions in UTC. Business logic uses branch timezone via `GymCalendar` (as the routines do today).

## 4. Cutover of `forge-maintenance` (no double-run, no gap)

1. Deploy `Forge.Worker` with `MaintenanceJob` registered but **paused** (`Forge:Jobs:Maintenance:Enabled=false`).
2. In one change window: run `SELECT cron.unschedule('forge-maintenance');` on the database, set the flag to `true`, and trigger one run manually from the dashboard.
3. Verify `job_runs`/`job_checkpoints` advance every 15 min for 24 h. Compare membership state transitions against the previous day's pattern.
4. Rollback: disable the flag, then `SELECT cron.schedule('forge-maintenance','*/15 * * * *','SELECT forge.run_maintenance()');`.
5. The advisory lock in the job makes accidental overlap harmless.

## 5. Phase 2 (optional, later): port maintenance logic to C#

Port `run_membership_lifecycle` and `reconcile_ledgers` to C# only if there is a reason (testability, cross-module events). Run the C# version in **shadow mode** on a restored copy, diffing `membership_events` and `reconciliation_incidents`, for at least 2 weeks before switching.
