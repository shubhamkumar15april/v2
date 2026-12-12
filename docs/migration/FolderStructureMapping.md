# Folder structure mapping and proposed .NET solution

The logical structure is preserved: every file in `client/src/server/features/*` becomes a **module** with the same name, and the `api / domain / services / platform` layers map to `Api / Domain / Application / Infrastructure`. The frontend folder stays where it is.

## 1. Proposed repository layout

```text
Forge-Project/
├── client/                                  # UNCHANGED Next.js app (server/ and app/api/v1 removed at the end)
├── server/                                  # NEW .NET 10 backend (name reused from the pre-f5c50ed layout)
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
│   │   │   ├── Abstractions/ (ICurrentUser, ICurrentBranch, IClock, IAuditWriter, IIdempotencyStore, IJobScheduler, IUnitOfWork)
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
│   │   └── Forge.Tools/                     # CLI: setup token, role config, backup/restore (ports of client/scripts/*.mjs)
│   └── tests/
│       ├── Forge.Domain.Tests/              # pure unit tests (state machines, money, gym day, punch classifier)
│       ├── Forge.Application.Tests/         # validators, use cases with fakes
│       ├── Forge.Infrastructure.Tests/      # Testcontainers PG17: constraints, grants, routines, crypto compatibility vectors
│       ├── Forge.Api.Tests/                 # WebApplicationFactory: auth, CSRF, problem shapes, endpoints
│       ├── Forge.Contract.Tests/            # generated OpenAPI == docs/openapi.json; backend-agnostic parity suite
│       └── Forge.Architecture.Tests/        # NetArchTest: layer + module boundary rules
├── database/                                # NEW: canonical DB assets (moved from supabase/)
│   ├── baseline/                            # squashed, Supabase-neutral schema (from supabase/migrations)
│   ├── recovery/replay-tombstones.sql
│   └── seed/ (dev only)
├── deploy/
│   ├── docker/ (Dockerfile.dotnet with api/worker/tools targets, Dockerfile.web)
│   ├── compose/ (compose.yaml, compose.dev.yaml, compose.prod.yaml)
│   ├── nginx/ (forge.conf, snippets/security-headers.conf)  # extends existing deploy/nginx
│   ├── caddy/, cloudflare/                  # kept as alternatives
│   └── observability/ (otel-collector.yaml)
├── supabase/                                # retained read-only until Supabase exit (Phase 6), then archived
└── docs/migration/                          # this blueprint
```

## 2. One-to-one mapping

| Current path | Target location |
| --- | --- |
| `client/src/app/api/v1/[...path]/route.ts` | `Forge.Api/Program.cs` (`MapGroup("/api/v1")`) + nginx `location /api/v1/` |
| `client/src/server/api/dispatch.ts` | `Forge.Api/Middleware/*` + `Filters/*` + `RateLimiting/*` (pipeline order documented in `ApiMigrationPlan.md` §2) |
| `server/api/router.ts`, `registry.ts` | ASP.NET Core endpoint routing (templates `{id}`). Registration in `Program.cs` via `app.MapForgeModules()` |
| `server/api/context.ts` | `ICurrentUser`, `ICurrentBranch`, `HttpContext` + `IfMatchFilter`, `CreatedAtRoute` helpers |
| `server/api/input.ts` | `Forge.Application/<Module>/Validators/*` (FluentValidation) + strict `JsonSerializerOptions` |
| `server/api/pagination.ts` | `Forge.Infrastructure/Crypto/CursorSigner` + `KeysetPage<T>` in SharedKernel |
| `server/api/problem.ts` | `Forge.SharedKernel/Problems` + `ForgeProblemDetailsWriter` |
| `server/api/csv.ts` | `Forge.Infrastructure/Export/SafeCsvWriter` (formula-injection escaping) |
| `server/domain/access.ts` | `Forge.Domain/Common/Roles.cs`, authorization policies |
| `server/domain/dates.ts` | `Forge.Domain/Common/GymCalendar.cs` (NodaTime) |
| `server/services/audit.ts` | `Forge.Infrastructure/Persistence/AuditWriter` (`IAuditWriter`) |
| `server/services/idempotency.ts` | `Forge.Api/Filters/IdempotencyFilter` + `IdempotencyStore` |
| `server/platform/postgres.ts` | `ForgeDbContext` + `NpgsqlDataSource` (pool sizing, command timeout = `FORGE_DB_QUERY_TIMEOUT_MS`) |
| `server/platform/supabase-auth.ts`, `supabase-fetch.ts` | Removed. Replaced by `Security/*` (local password verification, sessions, JWT) |
| `server/platform/crypto.ts` | `Forge.Infrastructure/Crypto/AppSecret` (HMAC signatures, sha256 hash, tokens, prefixed IDs) |
| `server/platform/outbound-security.ts` | `Forge.Infrastructure/Outbound/*` |
| `server/platform/provider-crypto.ts`, `biometric-idms.ts` (crypto part) | `Forge.Infrastructure/Crypto/ConnectorSecretProtector` |
| `server/platform/biometric-idms.ts` (HTTP part) | `Forge.Infrastructure/Biometrics/IdmsClient` (typed `HttpClient`) |
| `server/platform/biometric-punches.ts` | `Forge.Domain/Biometrics/PunchClassifier` |
| `server/features/<x>.ts` | `Forge.Api/Endpoints/<X>Endpoints.cs` + `Forge.Application/<X>/` + `Forge.Domain/<X>/` + `Persistence/Configurations/<X>/` |
| `server/features/identity/*` | `Identity` module + `Forge.Infrastructure/Security/*` |
| `supabase/migrations/*.sql` | Embedded as-is into Forge.Infrastructure + compat preamble → EF Core `ForgeBaseline` migration (implemented) |
| `supabase/functions/forge-csv-preview` | `Forge.Infrastructure/Imports/CsvPreviewService` (in-process, `forge_importer` data source) |
| `supabase/migrations/…0700_schedule_jobs.sql` (pg_cron) | `Forge.Worker/Jobs/MaintenanceJob` (Hangfire recurring) |
| `supabase/recovery/replay-tombstones.sql` | `database/recovery/` + `Forge.Tools restore` |
| `client/scripts/supabase-setup.mjs` | `Forge.Tools setup` (roles + setup token) |
| `client/scripts/backup.mjs` | `Forge.Tools backup create|verify|restore|tombstones` (same `FRGBKP01` format) |
| `client/scripts/cloudflare.mjs` | Retired (or kept for a web-only edge deployment) |
| `client/src/__tests__/server/*` | Restated as xUnit in `Forge.Api.Tests` / `Forge.Infrastructure.Tests` |
| `client/e2e/*` | Unchanged; run against the Docker Compose stack |

## 3. Module list (identical names to the current feature files)

`Identity` (identity/*), `Admin` → split into `Organization` (branches, settings, preferences) + `Accounts` (users) + `Insights` (overview, insights, audit read), `Members`, `Memberships`, `Catalog` → split into `Plans`, `Trainers`, `Renewals`, `Billing`, `Classes`, `Operations` (check-ins, attendance, inventory, assets, maintenance, expenses, announcements), `Leads`, `Portal`, `Privacy`, `Reports`, `Imports`, `Biometrics`, `Integrations`.

Splitting `admin.ts` and `catalog.ts` is the only structural change. Their current content spans several contexts. The endpoint **paths do not change**.

## 4. Boundary rules (enforced by `Forge.Architecture.Tests`)

1. Domain references only SharedKernel and NodaTime.
2. Application references Domain and SharedKernel. It has no EF Core or ASP.NET Core references.
3. A module's Application layer may reference another module's **Application contracts** (`I<X>Queries`) only.
4. Endpoints contain no business logic: they validate, call the use case and map the result.
5. Only Infrastructure talks to PostgreSQL, HTTP or crypto primitives.
