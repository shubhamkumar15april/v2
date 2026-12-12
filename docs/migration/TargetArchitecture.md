# Target architecture: .NET 10 + PostgreSQL 17 + Hangfire + Docker

## 1. Goals and non-negotiables

1. The Next.js frontend keeps working **without functional change**. It still calls same-origin `/api/v1/*` with cookies and `X-CSRF-TOKEN`.
2. The HTTP contract (`docs/openapi.json`) is preserved: paths, verbs, status codes, problem codes, headers (`ETag`, `If-Match`, `Idempotency-Key`, `Location`, `X-Correlation-ID`) and JSON shapes, **including JSON value types**.
3. Business rules are preserved exactly, including those enforced by PostgreSQL (constraints, grants, PL/pgSQL).
4. Security posture is equal or stronger: least-privilege DB roles, HttpOnly cookies, CSRF, SSRF guard, encrypted secrets, rate limits, MFA.
5. Migration is incremental and reversible at every step (strangler fig). There is no big-bang cutover.

## 2. Logical view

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

## 3. Architecture style

- **Clean Architecture** with dependencies pointing inward: `Api/Worker → Infrastructure → Application → Domain`, and `SharedKernel` is used by all of them.
- **Modular monolith**: one deployable API, internally split into bounded-context modules that mirror today's `server/features/*` files. Each module has its own Domain, Application and Infrastructure folders and exposes only an application interface plus endpoint mappings. Cross-module calls go through application interfaces, never through another module's EF entities.
- **DDD**: aggregates for Member, Membership, Invoice, Payment, Class, Lead, WorkoutPlan, Connector and others (see `DomainModel.md`). Value objects: `Money` (long minor units + currency), `GymDay` (LocalDate), `BranchId`, `PhoneNumber` (E.164), `Email`. Domain events are dispatched in-process after commit and used for audit and integration triggers.
- **No microservices.** The current system is a single transactional unit (multi-step writes share one transaction). Splitting it would add distributed-transaction risk with no benefit at gym scale.

## 4. Key decisions (ADR summary)

| # | Decision | Rationale |
| --- | --- | --- |
| T-01 | **ASP.NET Core Minimal API endpoint groups per module** (`MapGroup("/api/v1/members")`) | Matches today's route-table design one-to-one, is the fastest .NET hosting model, and works with built-in OpenAPI |
| T-02 | **Built-in `Microsoft.AspNetCore.OpenApi`** document generation plus Swagger UI (or Scalar) in Development only. CI diffs the generated document against `docs/openapi.json` | Keeps the contract test and the `gen:api` frontend typing workflow |
| T-03 | **EF Core 10 + Npgsql, database-first adoption.** The existing schema is the baseline. EF owns migrations after the baseline. Raw SQL (`SqlQuery`, `ExecuteSql`) for hot paths, advisory locks, set-based reconciliation and calls into PL/pgSQL routines | Preserves constraints and routines exactly, and avoids rewriting proven SQL |
| T-04 | **NodaTime** (`Npgsql.EntityFrameworkCore.PostgreSQL.NodaTime`): `Instant` for `timestamptz`, `LocalDate` for `gym_day`/`date` | Same reasoning as the earlier ADR-002: avoids DST and Kind bugs |
| T-05 | **Keep PL/pgSQL business routines in phase 1** (`run_membership_lifecycle`, `reconcile_ledgers`, `member_access_status`, import routines). Port to C# only later, behind parity tests | "Preserve business logic exactly" at the lowest risk |
| T-06 | **JWT in HttpOnly cookies, backed by server-side sessions.** Short-lived access JWT (`forge_access`, 10 min, claims: `sub`, `sid`, `role`, `branch`, `mcp`, `stamp`) plus the existing opaque `forge_session` cookie as refresh/session handle in `forge.sessions` (idle 30 min, absolute 12 h, revocation). The frontend never sees tokens | Satisfies the "JWT" requirement without moving tokens into JavaScript (XSS risk) and keeps revocation, branch binding and password-change gating identical |
| T-07 | **CSRF preserved exactly**: `forge_csrf` cookie + `X-CSRF-TOKEN` = HMAC(`FORGE_APP_SECRET`, `csrf:`+raw), plus the origin check | No frontend change. Existing sessions and CSRF tokens stay valid across the cutover |
| T-08 | **Passwords**: ASP.NET Core Identity `PasswordHasher` (PBKDF2-SHA512, high iteration count) with a **bcrypt fallback verifier** for hashes migrated from Supabase `auth.users`, including the `forge-h:` sha384 pre-hash rule, and rehash on first successful login. Identity is used for hashing and lockout primitives only, not its schema | Lets existing users sign in after leaving Supabase Auth, with no forced reset |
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

## 5. Runtime components

| Component | Tech | Responsibility |
| --- | --- | --- |
| `web` | Next.js 16 (Node 24) | UI, assets, PWA, demo mode. No DB or secrets after cutover (only `NEXT_PUBLIC_FORGE_MODE`) |
| `api` | ASP.NET Core 10 | `/api/v1`: auth, sessions, all business endpoints, webhooks, CSV preview (in-process, streaming) |
| `worker` | .NET 10 generic host + Hangfire server | Maintenance (lifecycle, reconciliation, export/idempotency expiry), reminder dispatch, auth-erasure retries, long biometric jobs |
| `postgres` | PostgreSQL 17 (container in dev and test; managed or VM in prod) | System of record. Extensions `pg_trgm`, `btree_gist` (today installed in schema `extensions`). `pg_cron` is no longer required |
| `nginx` | nginx (stable) | TLS, HSTS, CSP, routing, body limits (CSV 5 MiB + 64 KiB), gzip/brotli, real-IP handling |
| `otel-collector` (optional) | OpenTelemetry Collector | Export to Grafana/Loki/Tempo/Prometheus or a SaaS backend |

## 6. Security design

- **Cookies**: `forge_session`, `forge_access`, `forge_csrf` are HttpOnly, SameSite=Lax, Secure in production, `Path=/`. Names stay the same so the frontend is unchanged.
- **JWT**: ES256 or HS256 signing key from secret storage, issuer `forge`, audience `forge-web`. Key rotation through a `kid` keyring. The API validates the access JWT first, then checks `sid` against `forge.sessions` (cached at most 60 s, the same as today's touch throttle) so revocation takes effect within 60 s. Optionally, sensitive operations always hit the DB.
- **Authorization**: policy per role group (`Owners`, `Management`, `Desk`, `Staff`, `Session`), applied per endpoint with `.RequireAuthorization("Desk")`. A `MustChangePassword` filter allows only the session, logout and change-password endpoints. A branch-scope filter injects `ICurrentBranch`.
- **DB roles**: `forge_runtime` (API, same grants), `forge_importer` (CSV preview, used by the API through a separate `NpgsqlDataSource`), `forge_jobs` (worker: runtime grants plus maintenance routines plus the `hangfire` schema), `forge_migrator` (migrations only).
- **Secrets**: environment variables or Docker secrets in dev. A secret manager (Vault, Azure Key Vault or AWS Secrets Manager) in prod. Nothing secret in `NEXT_PUBLIC_*` (keep the CI scan).
- **Headers**: CSP, HSTS, XFO, nosniff and Permissions-Policy as in `next.config.ts`, set once at nginx with API overrides (`Cache-Control: private, no-store`).

## 7. Non-functional targets (carried over from the spec)

p95 ≤ 300 ms for search and lookup, ≤ 500 ms for overview and writes, ≤ 3 s for the 30-day report, on the A10.1 dataset (5k members, 550k attendance rows). These are verified by a k6/NBomber benchmark in CI-nightly against Testcontainers PG 17.

## 8. What is removed at the end of the migration

`client/src/server/**`, `client/src/app/api/v1/**`, Supabase dependencies (`@supabase/*`, `pg`, `pg-copy-streams`), `supabase/functions/**`, OpenNext/Wrangler deployment (or kept only for a static or edge front if still wanted), and `pg_cron`.
