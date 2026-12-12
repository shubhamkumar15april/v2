# Module migration catalog

For every current module: what it does, its dependencies, the .NET target, PostgreSQL notes, the API mapping, the complexity (S/M/L/XL) and the risks. Operation counts come from the route registry (161 total = 160 feature routes + `/health`). Paths are relative to `/api/v1` and **do not change**.

Common to all modules: endpoints in `Forge.Api/Endpoints/<Module>Endpoints.cs`, use cases in `Forge.Application/<Module>`, EF configurations in `Persistence/Configurations/<Module>`, validators reproducing `input.ts` messages, `IAuditWriter` in the same transaction, branch filter via `ICurrentBranch`.

---

### 1. Identity (`features/identity/routes.ts`, `session.ts`, `credentials.ts`, `mfa.ts`): 12 ops · **XL**
- **Purpose**: Setup, login and logout, session probe (`GET /session` + CSRF mint), change password, branch switch, `GET/… /me`, Owner TOTP MFA (setup, verify, challenge, recovery codes, reset).
- **Depends on**: Supabase Auth (password check, provisioning), `users`, `sessions`, `setup_tokens`, `mfa_*`, `auth_throttles`; crypto (HMAC, sha256, AES-GCM).
- **Target**: `Security/SessionStore`, `JwtIssuer` (cookie JWT, T-06), `CsrfService` (same HMAC), `ForgePasswordHasher` (PBKDF2 + bcrypt fallback with the `forge-h:` sha384 rule), `TotpService` (RFC 6238, ±1 step, replay guard via `matchedStep`), `MfaCrypto` (exact envelope format), login throttle on `auth_throttles`.
- **PostgreSQL**: add `users.password_hash`, `password_hash_alg`. Drop the FK `users.auth_user_id → auth.users` at Supabase exit. Keep `sessions.auth_session_id` nullable during coexistence.
- **API mapping**: 1:1. Cookies `forge_session`/`forge_csrf` unchanged. New `forge_access` cookie is invisible to the frontend.
- **Risks**: lockout of all users after the hash migration → **mitigation**: test vectors from real Supabase bcrypt hashes (including >72-byte and `forge-h:` passwords), dual-verify window, Owner recovery runbook. Session coexistence with the Next BFF → migrate this module **last** (see roadmap).

### 2. Organization + Accounts + Insights (`admin.ts`): 20 ops · **L**
- **Purpose**: branches (list, create), settings (get/patch), workspace and per-user preferences (`/preferences`, `/me/preferences`), users (CRUD, disable/enable, reset-password, branch assignments, session list/revoke), audit read, overview, insights summary/attention list.
- **Depends on**: Identity (sessions, step-up), advisory locks (`forge-branch-names`, `forge-active-owners`, `account:{email}`), Supabase Auth admin (user create/update).
- **Target**: split into three modules (Organization, Accounts, Insights). Provisioning moves to `IAccountProvisioner` (local hash). Advisory locks via `ExecuteSqlAsync("SELECT pg_advisory_xact_lock(hashtext({0}))")`.
- **PostgreSQL**: `hashtext()` key strings must match **exactly** during coexistence (both backends lock the same keys). Overview and insights SQL is aggregate-heavy, so keep it as raw SQL.
- **Risks**: last-Owner protection race → port with the same lock key, and add a concurrency test.

### 3. Members (`members.ts`): 11 ops · **L**
- **Purpose**: list/search (trigram, keyset), create, get, patch (ETag), delete-check, delete, history, export, deletion-requests, anonymize, assign trainer.
- **Depends on**: Memberships, Billing (export), Identity (portal user disable), `auth_erasure_tasks` (Supabase user deletion), Leads (scrub converted leads), Privacy.
- **Target**: `Member` aggregate, `MemberSearchQuery` (raw SQL on `search_text` GIN index), `AnonymizeMember` use case. Auth erasure becomes a Hangfire job (local user scrub after Supabase exit).
- **PostgreSQL**: member code sequence `member_sequences` (row lock), `search_text` stored generated column, E.164 phones.
- **Risks**: anonymization blast radius (G-07) → golden test comparing DB state before and after, field by field.

### 4. Memberships (`memberships.ts`): 6 ops · **L**
- **Purpose**: `POST /enrollments` (new member or `memberId`), renew, freeze, resume, cancel freeze, cancel.
- **Depends on**: Plans (versions), Billing (invoice creation), PL/pgSQL `cancel_membership`, `append_membership_event`, `reconcile_member`.
- **Target**: `Membership` aggregate + `MembershipStateMachine` (domain), calling the routines through `IMembershipLifecycle` in phase 1. Enrollment uses `IdempotencyFilter`.
- **PostgreSQL**: `end_date ≥ start_date`, EXCLUDE on freezes, events append-only.
- **Risks**: date-boundary bugs (gym day versus UTC) → NodaTime `LocalDate`, and parity tests run at branch-timezone midnight boundaries.

### 5. Catalog → Plans, Trainers, Renewals (`catalog.ts`): 13 ops · **M**
- **Purpose**: plans (list, get, create, patch, versions, archive; Owner-only writes), trainers (list, get, create, patch, availability CRUD), renewals list + follow-ups (create, close).
- **Target**: three modules. `PlanVersion` is immutable.
- **Risks**: low. Follow-up close idempotency.

### 6. Billing (`billing.ts`): 9 ops · **XL (business-critical)**
- **Purpose**: invoices (list, create, get, void), payments (list, create with allocations, get, allocate credit, refund).
- **Depends on**: Members, Memberships, advisory locks, idempotency, append-only grants, invoice sequences.
- **Target**: `Invoice` and `Payment` aggregates. Writes use **set-based raw SQL** (`unnest` arrays, as today) inside an EF transaction. `Money` value object (long minor units + ISO currency).
- **PostgreSQL**: `forge_runtime` has no UPDATE on `payments`, `payment_allocations`, `refunds`, so EF must never track-and-update them. Map them as **insert-only** (a SaveChanges interceptor throws on Modified/Deleted). Advisory lock `hashtextextended('payment:'||branch||':'||id,0)`.
- **API mapping**: amounts accept integer or string in requests. Responses keep the current numeric/string types per field (golden snapshot).
- **Risks**: double-charging, rounding and currency mismatch → property-based tests on allocation and refund math, idempotency replay tests, nightly reconciliation diff (Node versus .NET) during shadow run.

### 7. Classes (`classes.ts`): 11 ops · **M**
- **Purpose**: classes CRUD/cancel, bookings list/create/cancel.
- **Depends on**: AccessPolicy (`member_access_status`), Trainers.
- **Risks**: capacity race → `SELECT … FOR UPDATE` on the class row (same as today).

### 8. Operations (`operations.ts`): 15 ops · **M**
- **Purpose**: check-ins (+ overrides), attendance list, inventory (+ movements), assets, asset maintenance, expenses (+ void), announcements.
- **Target**: split by aggregate inside the module. Check-in is a hot path, so use an EF compiled query plus a direct routine call.
- **PostgreSQL**: `inventory_movements` and `expenses` are append-only. The no-negative-stock rule locks the parent item.
- **Risks**: check-in latency (p95 ≤ 300 ms) → benchmark gate.

### 9. Leads (`leads.ts`): 10 ops · **M**
- **Purpose**: list, get, create, patch, stage, activities, convert (links an enrollment).
- **Risks**: conversion must reuse the Memberships enrollment use case. Do not duplicate it.

### 10. Portal (`portal.ts`): 13 ops · **M**
- **Purpose**: member and trainer portal data, consents (list, withdraw), assessments, workout plans + versions + publish, member self-export, deletion request.
- **PostgreSQL / Privacy**: return 404 (not 403) for non-assigned staff. Consent gate.
- **Risks**: information leakage → authorization matrix tests per role × endpoint (generated from the current Vitest penetration suite).

### 11. Privacy (`privacy.ts`): 8 ops · **L**
- **Purpose**: member privacy export, export download by token, retention due list, confirm delete (scrub + tombstone), legal holds, reconciliation incidents (list, run, resolve).
- **Depends on**: `retention_candidates()`, `reconcile_ledgers()`, `export_artifacts`, `privacy_action_tombstones`.
- **Target**: export artifacts stay synchronous as today (a Hangfire job only if size requires it later). Expiry stays in `run_maintenance()` → `MaintenanceJob`.
- **Risks**: irreversible scrub → dry-run parity on a restored copy before enabling.

### 12. Reports (`reports.ts`): 3 ops · **S**
- **Purpose**: `GET /reports/{name}` (JSON/CSV), insights.
- **Target**: raw SQL queries ported verbatim. CSV via `SafeCsvWriter`. Streaming with `COPY … TO STDOUT` through `NpgsqlConnection.BeginTextExport`.
- **Risks**: 30-day report must stay ≤ 3 s p95.

### 13. Imports (`imports.ts` + edge function): 2 ops · **M**
- **Purpose**: CSV member import, preview (≤ 5 MiB) and apply (Owner).
- **Target**: in-process `CsvPreviewService` (CsvHelper streaming, libphonenumber-csharp) using a **separate `NpgsqlDataSource` with the `forge_importer` role**, calling `forge.create_import_preview` unchanged. Apply calls `forge.apply_import_preview`.
- **Risks**: phone normalization differences between libphonenumber-js and libphonenumber-csharp → shared fixture CSV with expected E.164 output. Multipart and raw body limits are set at nginx and Kestrel.

### 14. Biometrics (`biometrics.ts` + `platform/biometric-*`): 17 ops · **L**
- **Purpose**: TimeWatch iDMS connector config, device sync, time sync, pull logs, commands, device users, member mappings (+ resync), punches (list, ingest, resolve), revoke/reinstate device, reconcile-all.
- **Target**: typed `IdmsClient` behind the SSRF handler (LAN allowed per connector). `PunchClassifier` as a pure domain function. Long pulls become Hangfire jobs, while the endpoints keep their synchronous response contract.
- **PostgreSQL**: replay-safe unique keys on punch events.
- **Risks**: `frg_bio1/2` decryption compatibility → cross-language test vectors. Docker network reachability to the gym LAN → `network_mode`/routing documented in the Docker plan.

### 15. Integrations (`integrations.ts`): 10 ops · **L**
- **Purpose**: provider connectors per category (payment, messaging, accounting), payment webhooks (inbound, public, HMAC), webhook event list, reminders (list, dispatch), messaging consent, accounting export.
- **Target**: webhook endpoint reads the **raw body** (`EnableBuffering` + `PipeReader`) before verification, then verifies Stripe, Razorpay or Forge signatures. `ReminderDispatchJob` (Hangfire) with the same backoff formula (`computeRetryBackoffSeconds`). The dispatch endpoint enqueues and returns the same payload.
- **Risks**: signature verification over re-serialized JSON → always use raw bytes, and test with provider sample payloads.

### 16. Platform / health: 1 op · **S**
- `GET /health` → `MapHealthChecks` with an NpgSql check, returning the **same JSON body** (`status`, `database`, `timestampUtc`). It stays public.

---

## Complexity summary

| Complexity | Modules |
| --- | --- |
| XL | Identity, Billing |
| L | Organization/Accounts/Insights, Members, Memberships, Privacy, Biometrics, Integrations |
| M | Plans/Trainers/Renewals, Classes, Operations, Leads, Portal, Imports |
| S | Reports, Health |
