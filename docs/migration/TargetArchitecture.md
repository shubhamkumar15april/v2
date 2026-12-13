# Target architecture

The .NET 10 target: decisions, domain model, solution layout and dependencies.

Sections: Target architecture: .NET 10 + PostgreSQL 17 + Hangfire + Docker · Domain model (DDD view) · Folder structure mapping and proposed .NET solution · Folder structure improvement plan · Dependency map: current → target.

## Target architecture: .NET 10 + PostgreSQL 17 + Hangfire + Docker

> **Status (2026-12-13):** Implemented in the foundation: T-02, T-03 (baseline), T-04, T-07, T-09, T-10, T-11, T-12, T-14–T-16, T-18–T-20; T-06 implemented but off; T-08 superseded by Argon2id (implemented); T-13 partly (no OTLP/dashboards). Not implemented: T-01 beyond Health, T-17 (SSRF guard port).

### 1. Goals and non-negotiables

1. The Next.js frontend keeps working **without functional change**. It still calls same-origin `/api/v1/*` with cookies and `X-CSRF-TOKEN`.
2. The HTTP contract (`packages/api-contract/openapi.json`) is preserved: paths, verbs, status codes, problem codes, headers (`ETag`, `If-Match`, `Idempotency-Key`, `Location`, `X-Correlation-ID`) and JSON shapes, **including JSON value types**.
3. Business rules are preserved exactly, including those enforced by PostgreSQL (constraints, grants, PL/pgSQL).
4. Security posture is equal or stronger: least-privilege DB roles, HttpOnly cookies, CSRF, SSRF guard, encrypted secrets, rate limits, MFA.
5. Migration is incremental and reversible at every step (strangler fig). There is no big-bang cutover.

### 2. Logical view

```text
                    ┌──────────────────────── nginx (TLS, headers, gzip, request limits) ────────────────────────┐
 Browser ──HTTPS──► │  /            → web:3000   (Next.js standalone: pages, assets, sw.js, /api/health)         │
                    │  /api/v1/*    → api:8080   (ASP.NET Core)                                                  │
                    │  /ops/jobs    → worker:8081 (Hangfire dashboard, Owner-only, optional / internal only)     │
                    └─────────────────────────────────────────────────────────────────────────────────────────────┘
api (Forge.Api) ── EF Core 10 / Npgsql ──► PostgreSQL 17  (schema forge, role forge_runtime)
     │                                       ▲   schema hangfire (role forge_jobs)
     ├── enqueue ──► Hangfire storage ───────┘
     └── (migration period only) YARP fallback ──► web:3000 legacy Next BFF for not-yet-migrated operations
worker (Forge.Worker) ── Hangfire server: recurring + background jobs ──► PostgreSQL, iDMS, messaging providers
```

### 3. Architecture style

- **Clean Architecture** with dependencies pointing inward: `Api/Worker → Infrastructure → Application → Domain`, and `SharedKernel` is used by all of them.
- **Modular monolith**: one deployable API, internally split into bounded-context modules that mirror today's `apps/web/src/server/features/*` files. Each module has its own Domain, Application and Infrastructure folders and exposes only an application interface plus endpoint mappings. Cross-module calls go through application interfaces, never through another module's EF entities.
- **DDD**: aggregates for Member, Membership, Invoice, Payment, Class, Lead, WorkoutPlan, Connector and others (see `TargetArchitecture.md`). Value objects: `Money` (long minor units + currency), `GymDay` (LocalDate), `BranchId`, `PhoneNumber` (E.164), `Email`. Domain events are dispatched in-process after commit and used for audit and integration triggers.
- **No microservices.** The current system is a single transactional unit (multi-step writes share one transaction). Splitting it would add distributed-transaction risk with no benefit at gym scale.

### 4. Key decisions (ADR summary)

| # | Decision | Rationale |
| --- | --- | --- |
| T-01 | **ASP.NET Core Minimal API endpoint groups per module** (`MapGroup("/api/v1/members")`) | Matches today's route-table design one-to-one, is the fastest .NET hosting model, and works with built-in OpenAPI |
| T-02 | **Built-in `Microsoft.AspNetCore.OpenApi`** document generation plus Swagger UI (or Scalar) in Development only. CI diffs the generated document against `packages/api-contract/openapi.json` | Keeps the contract test and the `gen:api` frontend typing workflow |
| T-03 | **EF Core 10 + Npgsql, database-first adoption.** The existing schema is the baseline. EF owns migrations after the baseline. Raw SQL (`SqlQuery`, `ExecuteSql`) for hot paths, advisory locks, set-based reconciliation and calls into PL/pgSQL routines | Preserves constraints and routines exactly, and avoids rewriting proven SQL |
| T-04 | **NodaTime** (`Npgsql.EntityFrameworkCore.PostgreSQL.NodaTime`): `Instant` for `timestamptz`, `LocalDate` for `gym_day`/`date` | Same reasoning as the earlier ADR-002: avoids DST and Kind bugs |
| T-05 | **Keep PL/pgSQL business routines in phase 1** (`run_membership_lifecycle`, `reconcile_ledgers`, `member_access_status`, import routines). Port to C# only later, behind parity tests | "Preserve business logic exactly" at the lowest risk |
| T-06 | **JWT in HttpOnly cookies, backed by server-side sessions.** Short-lived access JWT (`forge_access`, 10 min, claims: `sub`, `sid`, `role`, `branch`, `mcp`, `stamp`) plus the existing opaque `forge_session` cookie as refresh/session handle in `forge.sessions` (idle 30 min, absolute 12 h, revocation). The frontend never sees tokens | Satisfies the "JWT" requirement without moving tokens into JavaScript (XSS risk) and keeps revocation, branch binding and password-change gating identical |
| T-07 | **CSRF preserved exactly**: `forge_csrf` cookie + `X-CSRF-TOKEN` = HMAC(`FORGE_APP_SECRET`, `csrf:`+raw), plus the origin check | No frontend change. Existing sessions and CSRF tokens stay valid across the cutover |
| T-08 | **Passwords** (_superseded 2026-12-13: Argon2id, see [Security.md](Security.md) §4; implemented in `Security/Passwords`_): ASP.NET Core Identity `PasswordHasher` (PBKDF2-SHA512, high iteration count) with a **bcrypt fallback verifier** for hashes migrated from Supabase `auth.users`, including the `forge-h:` sha384 pre-hash rule, and rehash on first successful login. Identity is used for hashing and lockout primitives only, not its schema | Lets existing users sign in after leaving Supabase Auth, with no forced reset |
| T-09 | **Hangfire 1.8 + Hangfire.PostgreSql** in a separate `hangfire` schema, running in a **separate worker process**. Recurring `forge-maintenance` (`*/15 * * * *`) replaces `pg_cron` | Required by the brief. Gives observability, retries and a dashboard. Using PostgreSQL storage means no Redis is required |
| T-10 | **No Redis at launch.** Current system has no cache. Rate limiting uses the ASP.NET Core `RateLimiter` (per instance, like today), and the login throttle stays in the DB. Add Redis only when scaling the API to more than one replica (distributed rate limit and output cache) | Avoids a new stateful dependency with no current need |
| T-11 | Request bodies are read as JSON documents (`JsonBody`) and fields with the ported `input.ts` readers (`Forge.Application.Common.Input`), so JavaScript type checks, trimming, **ignored unknown properties** and exact messages are preserved. FluentValidation handles cross-field and business rules on the resulting commands. _(Corrected during Phase 1: the BFF does not reject unknown properties.)_ | Typed model binding would change behavior and messages |
| T-12 | **ProblemDetails** customized to the exact current shape (`type` URI base, `traceId`, `instance`). `IExceptionHandler` maps SQLSTATEs exactly as today | Frontend error handling depends on it |
| T-13 | **Serilog** (compact JSON to stdout), enrichers for correlation ID, route, user and branch IDs, with a destructuring policy that redacts secrets. **OpenTelemetry** traces and metrics (ASP.NET Core, Npgsql, HttpClient, Hangfire) via OTLP | Observability without logging request bodies or PII |
| T-14 | **Mapping**: explicit projections (`Select(x => new Dto(...))`) and small static mappers. **No AutoMapper**: version 15+ is commercially licensed, and implicit mapping hides contract drift | Contract-exact DTOs. Licensing risk avoided |
| T-15 | **Tests**: xUnit v3, **Testcontainers (PostgreSQL 17)**, `WebApplicationFactory`, and FluentAssertions **7.x** (Apache-2.0) or a commercial v8 license. AwesomeAssertions (fork) is the alternative | FluentAssertions 8 changed license. Decide before Phase 1 |
| T-16 | **No MediatR** (commercial license since v13). Use plain application service interfaces plus endpoint filters for cross-cutting concerns | Simpler and license-free |
| T-17 | **Outbound HTTP**: `IHttpClientFactory` with a `SocketsHttpHandler.ConnectCallback` SSRF guard (resolve-then-connect, blocks private ranges unless the connector allows LAN). Standard resilience handler for timeouts and retries | Port of `outbound-security.ts` that is immune to DNS rebinding |
| T-18 | **Data Protection keys** persisted to PostgreSQL (`forge.data_protection_keys`). App-level crypto keeps the **current formats** (`frg_bio1/2`, MFA envelope, `FRGBKP01`) implemented with `AesGcm` | Existing encrypted data must decrypt unchanged |
| T-19 | **Strangler fig through YARP inside Forge.Api.** All `/api/v1` traffic goes to .NET. Operations not yet ported fall through to the legacy Next BFF. Migrated endpoints are switched on per module with feature flags | Per-endpoint cutover and instant rollback, without nginx regex sprawl |
| T-20 | **Containers**: Next.js `output: "standalone"` image, ASP.NET Core chiseled images (`runtime-deps`/`aspnet` noble-chiseled), non-root, read-only root filesystem | Small, secure images |

### 5. Runtime components

| Component | Tech | Responsibility |
| --- | --- | --- |
| `web` | Next.js 16 (Node 24) | UI, assets, PWA, demo mode. No DB or secrets after cutover (only `NEXT_PUBLIC_FORGE_MODE`) |
| `api` | ASP.NET Core 10 | `/api/v1`: auth, sessions, all business endpoints, webhooks, CSV preview (in-process, streaming) |
| `worker` | .NET 10 generic host + Hangfire server | Maintenance (lifecycle, reconciliation, export/idempotency expiry), reminder dispatch, auth-erasure retries, long biometric jobs |
| `postgres` | PostgreSQL 17 (container in dev and test; managed or VM in prod) | System of record. Extensions `pg_trgm`, `btree_gist` (today installed in schema `extensions`). `pg_cron` is no longer required |
| `nginx` | nginx (stable) | TLS, HSTS, CSP, routing, body limits (CSV 5 MiB + 64 KiB), gzip/brotli, real-IP handling |
| `otel-collector` (optional) | OpenTelemetry Collector | Export to Grafana/Loki/Tempo/Prometheus or a SaaS backend |

### 6. Security design

- **Cookies**: `forge_session`, `forge_access`, `forge_csrf` are HttpOnly, SameSite=Lax, Secure in production, `Path=/`. Names stay the same so the frontend is unchanged.
- **JWT**: ES256 or HS256 signing key from secret storage, issuer `forge`, audience `forge-web`. Key rotation through a `kid` keyring. The API validates the access JWT first, then checks `sid` against `forge.sessions` (cached at most 60 s, the same as today's touch throttle) so revocation takes effect within 60 s. Optionally, sensitive operations always hit the DB.
- **Authorization**: policy per role group (`Owners`, `Management`, `Desk`, `Staff`, `Session`), applied per endpoint with `.RequireAuthorization("Desk")`. A `MustChangePassword` filter allows only the session, logout and change-password endpoints. A branch-scope filter injects `ICurrentBranch`.
- **DB roles**: `forge_runtime` (API, same grants), `forge_importer` (CSV preview, used by the API through a separate `NpgsqlDataSource`), `forge_jobs` (worker: runtime grants plus maintenance routines plus the `hangfire` schema), `forge_migrator` (migrations only).
- **Secrets**: environment variables or Docker secrets in dev. A secret manager (Vault, Azure Key Vault or AWS Secrets Manager) in prod. Nothing secret in `NEXT_PUBLIC_*` (keep the CI scan).
- **Headers**: CSP, HSTS, XFO, nosniff and Permissions-Policy as in `next.config.ts`, set once at nginx with API overrides (`Cache-Control: private, no-store`).

### 7. Non-functional targets (carried over from the spec)

p95 ≤ 300 ms for search and lookup, ≤ 500 ms for overview and writes, ≤ 3 s for the 30-day report, on the A10.1 dataset (5k members, 550k attendance rows). These are verified by a k6/NBomber benchmark in CI-nightly against Testcontainers PG 17.

### 8. What is removed at the end of the migration

`apps/web/src/server/**`, `apps/web/src/app/api/v1/**`, Supabase dependencies (`@supabase/*`, `pg`, `pg-copy-streams`), `infra/supabase/functions/**`, OpenNext/Wrangler deployment (or kept only for a static or edge front if still wanted), and `pg_cron`.

---

## Domain model (DDD view)

> **Status (2026-12-13):** Design only. No aggregates, value objects or domain events exist yet beyond `Money`, `GymCalendar` and role groups.

Derived from the `forge` schema, `apps/web/src/server/features/*` and `docs/product/spec.md`. Everything except the platform-level entities is **branch-scoped** (`branch_id`).

### 1. Bounded contexts

| Context | Type | Owns tables | Upstream of |
| --- | --- | --- | --- |
| **Identity & Access** | Generic (security-critical) | `users`, `user_branches`, `sessions`, `setup_tokens`, `mfa_credentials`, `mfa_recovery_codes`, `mfa_challenges`, `auth_throttles`, `auth_erasure_tasks` | all |
| **Organization** (branches, settings, preferences) | Supporting | `branches`, `settings` (+ preference JSON) | all |
| **Membership** (members, plans, memberships) | **Core** | `members`, `member_sequences`, `plans`, `plan_versions`, `memberships`, `membership_events`, `freezes`, `renewal_follow_ups` | Billing, Attendance, Portal, Privacy |
| **Billing** (ledger) | **Core** | `invoices`, `invoice_lines`, `invoice_sequences`, `payments`, `payment_allocations`, `refunds` | Reporting, Integrations |
| **Attendance & Scheduling** | **Core** | `attendance`, `classes`, `bookings` | Reporting |
| **Training** | Supporting | `trainers`, `trainer_availability`, `trainer_assignments`, `workout_plans`, `workout_plan_versions`, `assessments`, `consents` | Portal, Privacy |
| **Facility Operations** | Supporting | `inventory_items`, `inventory_movements`, `assets`, `maintenance_tasks`, `expenses`, `announcements` | Reporting |
| **Sales (Leads/CRM)** | Supporting | `leads`, `lead_activities` | Membership (conversion) |
| **Privacy & Compliance** | Generic (regulatory) | `legal_holds`, `deletion_requests`, `privacy_action_tombstones`, `export_artifacts`, `reconciliation_incidents`, `audit_events` | — |
| **Data Import** | Supporting | `import_previews` | Membership |
| **Reporting & Insights** | Read model | none (reads across contexts) | — |
| **Biometric Devices** | Integration | `biometric_connectors`, `biometric_devices`, `biometric_member_mappings`, `biometric_punch_events` | Attendance |
| **External Connectors** | Integration | `provider_connectors`, `payment_webhook_events`, `reminder_jobs`, `messaging_consents` | Billing, Membership |
| **Platform** | Technical | `idempotency_records`, `job_runs`, `job_checkpoints`, `data_protection_keys` (new) | all |

`maintenance_tasks` belongs to Facility Operations: it is asset maintenance (`asset_id`, `due_on`), not job maintenance.

### 2. Aggregates and invariants

| Aggregate (root) | Children / value objects | Invariants to preserve |
| --- | --- | --- |
| **User** | branch assignments, MFA credential, recovery codes | Unique email. At least one active Owner (advisory lock `forge-active-owners`). Admin reset ⇒ `must_change_password`, rotated security stamp, all sessions revoked. Disabled users cannot authenticate |
| **Session** | — | Idle ≤ 30 min (sliding, touched ≥ 60 s), absolute ≤ 12 h, revocable, bound to a user and an active branch |
| **Branch** | Settings (timezone, currency) | Unique names (advisory lock `forge-branch-names`). Timezone defines the **gym day** |
| **Member** | member code (sequence per branch), PhoneNumber (E.164), consents | Trigram-searchable. Anonymization also disables the linked portal user, scrubs PII and scrubs converted leads. Delete is allowed only when `delete-check` passes |
| **Plan** | PlanVersion (immutable price/duration) | Owner-only changes. Archived plans are not sellable. Enrollment references a **version** |
| **Membership** | MembershipEvent (append-only), Freeze | State machine `scheduled → active ⇄ frozen → cancelled / expired`. `end_date ≥ start_date`. Cancelled memberships are not renewed (re-enroll instead). Freeze windows do not overlap (EXCLUDE). The lifecycle runs by gym day |
| **Invoice** | InvoiceLine, invoice number (sequence per branch) | Void is management-only. Total = sum of lines. Currency matches the payment |
| **Payment** | PaymentAllocation, Refund (all append-only) | Allocations ≤ amount. Same currency. Refund deallocation = exact `refund − unallocated`. Serialized by advisory lock `payment:{branch}:{id}`. Idempotent |
| **Class** | Booking | Capacity. Cancellation cascades to bookings. Booking requires eligible access |
| **Attendance (check-in)** | Override | Allowed only when `forge.member_access_status` permits. Override is management-only and audited |
| **InventoryItem** | InventoryMovement (append-only) | Stock never below zero (parent row lock, then sum) |
| **Expense** | — | Append-only. Void creates a correction |
| **Lead** | LeadActivity (append-only) | Stage transitions. Conversion links `converted_member_id` |
| **WorkoutPlan** | WorkoutPlanVersion | Publish creates a version. Visible only to the assigned trainer and the member. Needs active consent |
| **Assessment** | measures (JSON) | Needs active consent. Hidden (404) from non-assigned staff. Retention scrub: `measures={}`, `notes=NULL`, `deleted_at`, tombstone |
| **LegalHold / DeletionRequest** | Tombstone | A legal hold blocks the retention purge. Tombstones replay after restore |
| **ImportPreview** | rows (validated) | Created only by the importer role. Applied once by an Owner |
| **BiometricConnector** | Device, MemberMapping, PunchEvent | Encrypted API key (`frg_bio1/2`). Punch ingestion is replay-safe. Unmatched punches go to the review queue. Revoked devices are ignored |
| **ProviderConnector** | WebhookEvent, ReminderJob, MessagingConsent | Disconnected by default. HMAC-verified webhooks are processed once. Reminders only with opt-in consent, with exponential backoff |
| **IdempotencyRecord** | — | `(branch,user,key)` unique. 24 h TTL. Fingerprint match required |

### 3. Domain services and policies

- **MembershipLifecycleService**: wraps `forge.run_membership_lifecycle()` / `reconcile_member()` in phase 1, and is ported later.
- **AccessPolicy**: wraps `forge.member_access_status()` (check-in, booking).
- **LedgerReconciliationService**: wraps `forge.reconcile_ledgers(branch)` and produces `reconciliation_incidents`.
- **RetentionPolicy**: `forge.retention_candidates()` plus the 3-year default (`D-25`) and legal holds.
- **GymCalendar**: branch-local `LocalDate` math (port of `apps/web/src/server/domain/dates.ts`).
- **PunchClassifier**: port of `platform/biometric-punches.ts` (pure function; port first, with table-driven tests).
- **Policy defaults `D-01`–`D-34`**: keep them as configuration (`settings`) where the code makes them configurable. Do not hard-code new defaults.

### 4. Domain events (new, in-process)

`MemberEnrolled`, `MembershipStateChanged`, `PaymentRecorded`, `PaymentRefunded`, `InvoiceVoided`, `MemberAnonymized`, `CheckInRecorded`, `PunchIngested`, `ConsentWithdrawn`, `RetentionPurged`. They are used for audit writing (same transaction, outbox-free because it is the same DB) and for enqueuing Hangfire jobs **after commit** (`IDbContextTransaction` commit hook, or an outbox table if exactly-once is needed later).

### 5. Ubiquitous language

**Gym day**: branch-local calendar date. **Desk**: owner, manager or reception. **Minor units**: integer money (paise, cents). **Tombstone**: durable record of a privacy action, replayed after restore. **Step-up**: fresh Owner TOTP for sensitive operations. **Preview / apply**: two-phase CSV import.

---

## Folder structure mapping and proposed .NET solution

> **Status (2026-12-13):** Solution skeleton exists (`apps/api/Forge.slnx`, 7 projects, tests). Per-module folders do not exist yet (only Health).

The logical structure is preserved: every file in `apps/web/src/server/features/*` becomes a **module** with the same name, and the `api / domain / services / platform` layers map to `Api / Domain / Application / Infrastructure`. The frontend folder stays where it is.

### 1. Proposed repository layout

```text
Forge-Project/
├── apps/web/                                  # UNCHANGED Next.js app (apps/api/ and app/api/v1 removed at the end)
├── apps/api/                                  # NEW .NET 10 backend (name reused from the pre-f5c50ed layout)
│   ├── Forge.sln                            # or Forge.slnx (new XML solution format)
│   ├── Directory.Build.props                # net10.0, C# 14, nullable, TreatWarningsAsErrors, analyzers
│   ├── Directory.Packages.props             # central package versions (pinned)
│   ├── global.json                          # SDK pin (10.0.x)
│   ├── .editorconfig
│   ├── src/
│   │   ├── Forge.SharedKernel/              # Result, Problem codes, Entity/AggregateRoot, ValueObject, Money, GymDay, IDs, Guard
│   │   ├── Forge.Domain/                    # pure domain, one folder per bounded context
│   │   │   ├── Identity/  Organization/  Membership/  Billing/  Attendance/  Training/
│   │   │   ├── Operations/  Sales/  Privacy/  Imports/  Biometrics/  Integrations/
│   │   │   └── Common/ (Roles, RoleGroups, GymCalendar)
│   │   ├── Forge.Application/               # use cases per module: Commands/, Queries/, Dtos/, Validators/ (FluentValidation), Abstractions/
│   │   │   ├── Abstractions/ (ICurrentUser, ICurrentBranch, IClock, IAuditWriter, IIdempotencyStore, IUnitOfWork; IJobScheduler comes with the first enqueuing module)
│   │   │   └── <Module>/...                 # same module list as Domain, plus Reports/ Portal/
│   │   ├── Forge.Infrastructure/
│   │   │   ├── Persistence/ (ForgeDbContext, Configurations/<Module>/, Interceptors/, Migrations/, Baseline/*.sql, Sql/)
│   │   │   ├── Security/ (PasswordHasher w/ bcrypt fallback, JwtIssuer, SessionStore, CsrfService, MfaCrypto, TOTP, KeyRing)
│   │   │   ├── Crypto/ (ConnectorSecretProtector frg_bio1/2, BackupEnvelope FRGBKP01, CursorSigner)
│   │   │   ├── Outbound/ (SsrfGuardHandler, BoundedJsonReader, Redaction)
│   │   │   ├── Biometrics/ (IdmsClient, PunchClassifier)
│   │   │   ├── Integrations/ (PaymentWebhookVerifier: Stripe/Razorpay/Forge, MessagingClient, AccountingCsvWriter)
│   │   │   ├── Imports/ (CsvPreviewService - CsvHelper streaming, PhoneNormalizer - libphonenumber-csharp)
│   │   │   ├── Jobs/ (HangfireJobScheduler)
│   │   │   └── Observability/ (Serilog config, OpenTelemetry)
│   │   ├── Forge.Api/                       # ASP.NET Core host
│   │   │   ├── Program.cs
│   │   │   ├── Endpoints/<Module>Endpoints.cs   # one per current feature file; MapGroup + RequireAuthorization
│   │   │   ├── Filters/ (CsrfFilter, MustChangePasswordFilter, IdempotencyFilter, IfMatchFilter, BranchScopeFilter)
│   │   │   ├── Middleware/ (Correlation, RequestGuards: method-override, path params, ProblemDetails/SQLSTATE mapping)
│   │   │   ├── Auth/ (cookie-JWT bearer events, policies)
│   │   │   ├── RateLimiting/ (auth/write/read tiers)
│   │   │   ├── OpenApi/ (document transformers keeping current schema names)
│   │   │   └── LegacyProxy/ (YARP fallback to Next BFF - temporary)
│   │   ├── Forge.Worker/                    # Hangfire server host
│   │   │   ├── Program.cs
│   │   │   └── Jobs/ (MaintenanceJob, ReminderDispatchJob, AuthErasureJob, BiometricPullJob, ReconcileBranchJob)
│   │   └── Forge.Tools/                     # CLI: setup token, role config, backup/restore (ports of apps/web/scripts/*.mjs)
│   └── tests/
│       ├── Forge.Domain.Tests/              # pure unit tests (state machines, money, gym day, punch classifier)
│       ├── Forge.Application.Tests/         # validators, use cases with fakes
│       ├── Forge.Infrastructure.Tests/      # Testcontainers PG17: constraints, grants, routines, crypto compatibility vectors
│       ├── Forge.Api.Tests/                 # WebApplicationFactory: auth, CSRF, problem shapes, endpoints
│       ├── Forge.Contract.Tests/            # generated OpenAPI == packages/api-contract/openapi.json; backend-agnostic parity suite
│       └── Forge.Architecture.Tests/        # NetArchTest: layer + module boundary rules
├── database/                                # NEW: canonical DB assets (moved from supabase/)
│   ├── baseline/                            # squashed, Supabase-neutral schema (from infra/supabase/migrations)
│   ├── recovery/replay-tombstones.sql
│   └── seed/ (dev only)
├── infra/proxy/
│   ├── docker/ (Dockerfile.dotnet with api/worker/tools targets, Dockerfile.web)
│   ├── compose/ (compose.yaml, compose.dev.yaml, compose.prod.yaml)
│   ├── nginx/ (forge.conf, snippets/security-headers.conf)  # extends existing infra/proxy/nginx
│   ├── caddy/, cloudflare/                  # kept as alternatives
│   └── observability/ (otel-collector.yaml)
├── supabase/                                # retained read-only until Supabase exit (Phase 6), then archived
└── docs/migration/                          # this blueprint
```

### 2. One-to-one mapping

| Current path | Target location |
| --- | --- |
| `apps/web/src/app/api/v1/[...path]/route.ts` | `Forge.Api/Program.cs` (`MapGroup("/api/v1")`) + nginx `location /api/v1/` |
| `apps/web/src/server/api/dispatch.ts` | `Forge.Api/Middleware/*` + `Filters/*` + `RateLimiting/*` (pipeline order documented in `Api.md` §2) |
| `apps/web/src/server/api/router.ts`, `registry.ts` | ASP.NET Core endpoint routing (templates `{id}`). Registration in `Program.cs` via `app.MapForgeModules()` |
| `apps/web/src/server/api/context.ts` | `ICurrentUser`, `ICurrentBranch`, `HttpContext` + `IfMatchFilter`, `CreatedAtRoute` helpers |
| `apps/web/src/server/api/input.ts` | `Forge.Application/<Module>/Validators/*` (FluentValidation) + strict `JsonSerializerOptions` |
| `apps/web/src/server/api/pagination.ts` | `Forge.Infrastructure/Crypto/CursorSigner` + `KeysetPage<T>` in SharedKernel |
| `apps/web/src/server/api/problem.ts` | `Forge.SharedKernel/Problems` + `ForgeProblemDetailsWriter` |
| `apps/web/src/server/api/csv.ts` | `Forge.Infrastructure/Export/SafeCsvWriter` (formula-injection escaping) |
| `apps/web/src/server/domain/access.ts` | `Forge.Domain/Common/Roles.cs`, authorization policies |
| `apps/web/src/server/domain/dates.ts` | `Forge.Domain/Common/GymCalendar.cs` (NodaTime) |
| `apps/web/src/server/services/audit.ts` | `Forge.Infrastructure/Persistence/AuditWriter` (`IAuditWriter`) |
| `apps/web/src/server/services/idempotency.ts` | `Forge.Api/Filters/IdempotencyFilter` + `IdempotencyStore` |
| `apps/web/src/server/platform/postgres.ts` | `ForgeDbContext` + `NpgsqlDataSource` (pool sizing, command timeout = `FORGE_DB_QUERY_TIMEOUT_MS`) |
| `apps/web/src/server/platform/supabase-auth.ts`, `supabase-fetch.ts` | Removed. Replaced by `Security/*` (local password verification, sessions, JWT) |
| `apps/web/src/server/platform/crypto.ts` | `Forge.Infrastructure/Crypto/AppSecret` (HMAC signatures, sha256 hash, tokens, prefixed IDs) |
| `apps/web/src/server/platform/outbound-security.ts` | `Forge.Infrastructure/Outbound/*` |
| `apps/web/src/server/platform/provider-crypto.ts`, `biometric-idms.ts` (crypto part) | `Forge.Infrastructure/Crypto/ConnectorSecretProtector` |
| `apps/web/src/server/platform/biometric-idms.ts` (HTTP part) | `Forge.Infrastructure/Biometrics/IdmsClient` (typed `HttpClient`) |
| `apps/web/src/server/platform/biometric-punches.ts` | `Forge.Domain/Biometrics/PunchClassifier` |
| `apps/web/src/server/features/<x>.ts` | `Forge.Api/Endpoints/<X>Endpoints.cs` + `Forge.Application/<X>/` + `Forge.Domain/<X>/` + `Persistence/Configurations/<X>/` |
| `apps/web/src/server/features/identity/*` | `Identity` module + `Forge.Infrastructure/Security/*` |
| `infra/supabase/migrations/*.sql` | Embedded as-is into Forge.Infrastructure + compat preamble → EF Core `ForgeBaseline` migration (implemented) |
| `infra/supabase/functions/forge-csv-preview` | `Forge.Infrastructure/Imports/CsvPreviewService` (in-process, `forge_importer` data source) |
| `infra/supabase/migrations/…0700_schedule_jobs.sql` (pg_cron) | `Forge.Worker/Jobs/MaintenanceJob` (Hangfire recurring) |
| `infra/supabase/recovery/replay-tombstones.sql` | `database/recovery/` + `Forge.Tools restore` |
| `apps/web/scripts/supabase-setup.mjs` | `Forge.Tools setup` (roles + setup token) |
| `apps/web/scripts/backup.mjs` | `Forge.Tools backup create|verify|restore|tombstones` (same `FRGBKP01` format) |
| `apps/web/scripts/cloudflare.mjs` | Retired (or kept for a web-only edge deployment) |
| `apps/web/src/__tests__/server/*` | Restated as xUnit in `Forge.Api.Tests` / `Forge.Infrastructure.Tests` |
| `apps/web/e2e/*` | Unchanged; run against the Docker Compose stack |

### 3. Module list (identical names to the current feature files)

`Identity` (identity/*), `Admin` → split into `Organization` (branches, settings, preferences) + `Accounts` (users) + `Insights` (overview, insights, audit read), `Members`, `Memberships`, `Catalog` → split into `Plans`, `Trainers`, `Renewals`, `Billing`, `Classes`, `Operations` (check-ins, attendance, inventory, assets, maintenance, expenses, announcements), `Leads`, `Portal`, `Privacy`, `Reports`, `Imports`, `Biometrics`, `Integrations`.

Splitting `admin.ts` and `catalog.ts` is the only structural change. Their current content spans several contexts. The endpoint **paths do not change**.

### 4. Boundary rules (enforced by `Forge.Architecture.Tests`)

1. Domain references only SharedKernel and NodaTime.
2. Application references Domain and SharedKernel. It has no EF Core or ASP.NET Core references.
3. A module's Application layer may reference another module's **Application contracts** (`I<X>Queries`) only.
4. Endpoints contain no business logic: they validate, call the use case and map the result.
5. Only Infrastructure talks to PostgreSQL, HTTP or crypto primitives.

---

## Folder structure improvement plan

> **Status (2026-12-13):** Done: shared .NET test helpers, historical docs removed, member page/panels split, docs consolidation. Open: remaining large components.

### 1. Current structure, against the requested target

| Requested | Current | Verdict |
| --- | --- | --- |
| `src/Api` | `apps/api/src/Host/Forge.Api` | ✅ Same role. Keep the `Forge.` prefix: it is the assembly, namespace and package identity |
| `src/Application` | `apps/api/src/BuildingBlocks/Forge.Application` | ✅ |
| `src/Domain` | `apps/api/src/BuildingBlocks/Forge.Domain` | ✅ |
| `src/Infrastructure` | `apps/api/src/BuildingBlocks/Forge.Infrastructure` | ✅ |
| `src/BackgroundJobs` | `apps/api/src/Host/Forge.Worker` (host) + `Forge.Infrastructure/Jobs` (job classes) | ✅ Same role under a different name. The host stays separate so the API never runs a Hangfire server. **Do not rename**: it would churn Dockerfiles, Compose, CI and docs for no gain |
| `src/SharedKernel` | `apps/api/src/BuildingBlocks/Forge.SharedKernel` | ✅ |
| `src/Contracts` | — | **Not yet.** Request/response DTOs live with their module in `Forge.Api/Modules/<Name>/`. Create `Forge.Contracts` only when a second consumer needs the same DTOs (an SDK, another service, or a generated TypeScript client) |
| `Tests` | `apps/api/tests/*` (5 projects) + `apps/api/tests/Shared` (compile-linked) | 🟡 Replace the compile-linked folder with a real `Forge.Testing` project (fake GoTrue, Postgres fixture, seeding, parity-vector loader) |
| `Docker` | `infra/proxy/docker`, `infra/proxy/compose`, `infra/proxy/nginx`, plus `infra/proxy/caddy`, `infra/proxy/cloudflare` | ✅ One `infra/proxy/` root for every runtime target is clearer than `src/Docker` |
| `Docs` | `docs/` (17 Markdown files) + `docs/migration/` (29) | 🟡 Too many overlapping documents (§4) |

The repository is two products during the migration:

```text
apps/web/            Next.js UI + legacy BFF (apps/web/src/server, removed at Phase 8)
apps/api/            .NET 10 backend
supabase/          DDL source of truth during coexistence
infra/proxy/            containers, proxies, tunnels
docs/              product, operations, migration
```

That split is the most important structural boundary and should stay. Folding `apps/web/` into `src/` would mix Node and .NET toolchains in one tree.

### 2. Inside `apps/api/`

```text
apps/api/
├── Forge.slnx · Directory.Build.props · Directory.Packages.props · global.json · .config/dotnet-tools.json
├── src/
│   ├── Forge.SharedKernel/           problems, ids
│   ├── Forge.Domain/<Context>/       aggregates per bounded context (TargetArchitecture.md), only when a module needs them
│   ├── Forge.Application/<Module>/   use cases + validators, only for write-heavy modules
│   ├── Forge.Infrastructure/         Persistence/(Configurations|Migrations|Baseline), Security, Crypto, Jobs, Json, Options
│   ├── Forge.Api/                    Pipeline, Auth, Problems, Hosting, Legacy (removed at Phase 8), Modules/<Name>/
│   ├── Forge.Worker/                 Hangfire host
│   └── Forge.Tools/                  operator CLI
└── tests/  Forge.Domain.Tests · Forge.Infrastructure.Tests · Forge.Api.Tests · Forge.Worker.Tests · Forge.Architecture.Tests · Forge.Testing (new) · vectors/
```

**Module layout rule (vertical slice inside the layers):** a module is `Api/Modules/<Name>/<Name>Module.cs` (endpoints + DTOs), `Application/<Name>/` (only if it has write logic), `Domain/<Name>/` (only if it has aggregates) and `Infrastructure/Persistence/Configurations/<Name>/`. Read-only modules (reports, insights) skip Application and Domain.

### 3. What should move, stay or go

| Action | Item | Reason |
| --- | --- | --- |
| **Remove (done)** | `IJobScheduler`, `HangfireJobScheduler`, the API Hangfire client, unused NuGet packages, frontend `zod` | Dead code and dependencies (the enterprise review §2) |
| **Move** | `apps/api/tests/Shared/FakeGoTrue.cs` + session seeding (3 copies) + `ParityVectors` (2 copies) → `apps/api/tests/Forge.Testing` | One copy of each test helper |
| **Delete** (done) | `docs/DECISIONS.md`, `STATUS.md`, `REQUIREMENT_TRACEABILITY_MATRIX.md`, `PROJECT_IMPLEMENTATION_PLAN.md`, `ACCEPTANCE.md`, `TECHNICAL_RISK_REGISTER.md` | They described the removed ASP.NET backend; still in git history at `e687849` |
| **Remove at Phase 8** | `apps/web/src/server/**`, `apps/web/src/app/api/v1/**`, `infra/supabase/functions/**`, `Forge.Api/Legacy` | End of coexistence |
| **Stay** | `apps/web/`, `apps/api/`, `supabase/`, `infra/proxy/`, `docs/` top-level split; `Forge.*` project names | Clear ownership; no churn |
| **Frontend** | Split `member-workspace-panels.tsx` (2,262 lines), `members/[id]/page.tsx` (1,843), `app-shell.tsx` (1,626), `settings-hub.tsx` (1,481) by panel or section; use generated `schema.d.ts` types instead of 33 hand-written DTOs | Onboarding and review cost; type drift |

### 4. Documentation consolidation (done 2026-12-13)

Applied: 51 Markdown files became 23. `docs/migration` holds the index, the tracker, 9 topic documents and the last dated review (`reviews/2026-12-13-enterprise-review.md`). Ledgers of the removed ASP.NET backend and the pre-build plan were deleted (they remain in git history at commit `e687849`). The per-file review is in `docs/README.md`.

---

## Dependency map: current → target

> **Status (2026-12-13):** Package mapping partly realised (Npgsql/EF, Hangfire, Serilog, OTel, YARP, Argon2id, BCrypt in use). Phone, CSV and TOTP packages not added (their modules are not ported).

### 1. Runtime dependencies

```text
CURRENT                                             TARGET
Browser ─► Next.js (UI + BFF)                       Browser ─► nginx ─┬─► web (Next.js UI only)
            ├─► Supabase Postgres (forge_runtime)                     └─► api (ASP.NET Core)
            ├─► Supabase Auth                                                ├─► PostgreSQL 17 (forge_runtime / forge_importer)
            ├─► Edge fn csv-preview ─► Postgres                              ├─► Hangfire storage (enqueue only)
            ├─► iDMS, messaging providers                                    ├─► iDMS, messaging providers (SSRF-guarded HttpClient)
            └◄─ payment webhooks                                             └◄─ payment webhooks
pg_cron ─► forge.run_maintenance()                  worker (Hangfire) ─► PostgreSQL 17 (forge_jobs) ─► forge.run_maintenance()
Cloudflare Workers + Hyperdrive                                      ─► iDMS, messaging providers
                                                    migrator (one-shot) ─► PostgreSQL 17 (forge_migrator)
```

### 2. Module dependency graph (target; arrows = "calls application contract of")

```text
Identity ◄──────────── every module (ICurrentUser, ICurrentBranch, policies)
Organization ◄──────── every module (branch settings: timezone, currency)
Plans ◄── Memberships ◄── Leads (convert) / Imports (apply) / Portal
Members ◄── Memberships, Billing, Classes, Operations(check-in), Portal, Privacy, Biometrics, Integrations(consent)
Memberships ◄── Operations(check-in via AccessPolicy), Classes(booking), Renewals, Insights
Billing ◄── Memberships(enrollment invoice), Integrations(webhook reconciliation), Insights, Reports
Training(Trainers) ◄── Members(assign), Classes, Portal
Biometrics ──► Operations(attendance ingest)
Privacy ──► Members, Training(assessments), Billing(read for export)
Insights/Reports ──► read models across Members, Memberships, Billing, Operations (raw SQL, read-only)
Platform (Audit, Idempotency, Jobs, Crypto, Outbound) ◄── all modules
```

There are no cycles in the target: Memberships owns enrollment, and Billing exposes `IInvoiceIssuer` used by Memberships. The webhook reconciliation in Integrations calls `IPaymentRecorder` from Billing. Cycles are checked by `Forge.Architecture.Tests`.

### 3. Shared libraries

| Current | Target |
| --- | --- |
| `apps/web/src/server/api/*` helpers | `Forge.SharedKernel` + `Forge.Api` filters |
| `apps/web/src/server/services/audit.ts`, `idempotency.ts` | `Forge.Infrastructure` (`IAuditWriter`, `IIdempotencyStore`) |
| `apps/web/src/server/platform/crypto.ts` | `Forge.Infrastructure/Crypto` |
| `apps/web/src/server/domain/*` | `Forge.Domain/Common` |
| `apps/web/src/generated/api-schema.d.ts` | unchanged (generated from .NET OpenAPI) |
| `apps/web/src/modules/*`, `lib/*` | unchanged |

### 4. Package mapping (Node → .NET)

| Purpose | Current (npm) | Target (NuGet) |
| --- | --- | --- |
| Web framework | next (route handlers) | ASP.NET Core 10 Minimal APIs |
| DB driver | pg, pg-copy-streams | Npgsql 10, Npgsql.EntityFrameworkCore.PostgreSQL 10 (+ .NodaTime) |
| ORM | — (raw SQL) | EF Core 10 (+ raw SQL) |
| Auth | @supabase/supabase-js, @supabase/ssr | Microsoft.AspNetCore.Authentication.JwtBearer (cookie-sourced token), Konscious.Security.Cryptography.Argon2 (Argon2id, implemented), BCrypt.Net-Next (legacy verify) |
| TOTP | custom | custom (RFC 6238; port) or Otp.NET |
| Validation | custom `input.ts`, zod | FluentValidation 12 |
| Phone | libphonenumber-js | libphonenumber-csharp |
| CSV | csv-parse (edge fn), custom writer | CsvHelper |
| Jobs | pg_cron | Hangfire.Core, Hangfire.AspNetCore, Hangfire.PostgreSql |
| Logging | console | Serilog.AspNetCore, Serilog.Formatting.Compact, Serilog.Enrichers.Span |
| Telemetry | — | OpenTelemetry.Extensions.Hosting + ASP.NET Core / Http / Npgsql / Hangfire instrumentation |
| OpenAPI | hand-maintained `openapi.json` | Microsoft.AspNetCore.OpenApi (+ Swashbuckle.AspNetCore.SwaggerUI or Scalar.AspNetCore, Development only) |
| Proxy (temporary) | — | Yarp.ReverseProxy |
| Resilience | custom timeouts | Microsoft.Extensions.Http.Resilience (removed as unused; add with the first outbound module) |
| Time | Date + custom gym-day | NodaTime |
| Tests | vitest, playwright | xUnit v3, FluentAssertions 7.x or a licensed v8 (or AwesomeAssertions), Testcontainers.PostgreSql, Microsoft.AspNetCore.Mvc.Testing, NetArchTest.Rules, Bogus; Playwright unchanged |
| Mapping | — | none (explicit projections). AutoMapper intentionally avoided (license) |

All versions are pinned centrally in `apps/api/Directory.Packages.props` at implementation time to the latest stable releases compatible with .NET 10.

### 5. External systems

| System | Current | Target | Change |
| --- | --- | --- | --- |
| PostgreSQL | Supabase-hosted | PostgreSQL 17 (managed or container) | Hosting only. Schema preserved |
| Auth provider | Supabase Auth | In-house (ASP.NET Core) | Hash migration (bcrypt → Argon2id on login) |
| Scheduler | Supabase Cron | Hangfire | Same routine, same cadence |
| CSV function | Supabase Edge (Deno) | In-process service | Same importer role and routines |
| Hosting | Cloudflare Workers + Hyperdrive | Docker + nginx | New infrastructure |
| TimeWatch iDMS | HTTP | HTTP | Same API. Network path depends on hosting |
| Stripe / Razorpay / generic webhooks | inbound HMAC | inbound HMAC | Same URLs and signatures |
| SMS / WhatsApp / email providers | outbound signed HTTP | outbound signed HTTP | Same signatures and backoff |
| GitHub Actions | CI | CI/CD | Extended workflows |
