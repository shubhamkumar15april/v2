# Dependency map: current → target

## 1. Runtime dependencies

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

## 2. Module dependency graph (target; arrows = "calls application contract of")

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

## 3. Shared libraries

| Current | Target |
| --- | --- |
| `server/api/*` helpers | `Forge.SharedKernel` + `Forge.Api` filters |
| `server/services/audit.ts`, `idempotency.ts` | `Forge.Infrastructure` (`IAuditWriter`, `IIdempotencyStore`) |
| `server/platform/crypto.ts` | `Forge.Infrastructure/Crypto` |
| `server/domain/*` | `Forge.Domain/Common` |
| `client/src/lib/api/schema.d.ts` | unchanged (generated from .NET OpenAPI) |
| `client/src/components/*`, `lib/*` | unchanged |

## 4. Package mapping (Node → .NET)

| Purpose | Current (npm) | Target (NuGet) |
| --- | --- | --- |
| Web framework | next (route handlers) | ASP.NET Core 10 Minimal APIs |
| DB driver | pg, pg-copy-streams | Npgsql 10, Npgsql.EntityFrameworkCore.PostgreSQL 10 (+ .NodaTime) |
| ORM | — (raw SQL) | EF Core 10 (+ raw SQL) |
| Auth | @supabase/supabase-js, @supabase/ssr | Microsoft.AspNetCore.Authentication.JwtBearer (cookie-sourced token), Microsoft.Extensions.Identity.Core (PasswordHasher), BCrypt.Net-Next (legacy verify) |
| TOTP | custom | custom (RFC 6238; port) or Otp.NET |
| Validation | custom `input.ts`, zod | FluentValidation 12 |
| Phone | libphonenumber-js | libphonenumber-csharp |
| CSV | csv-parse (edge fn), custom writer | CsvHelper |
| Jobs | pg_cron | Hangfire.Core, Hangfire.AspNetCore, Hangfire.PostgreSql |
| Logging | console | Serilog.AspNetCore, Serilog.Formatting.Compact, Serilog.Enrichers.Span |
| Telemetry | — | OpenTelemetry.Extensions.Hosting + ASP.NET Core / Http / Npgsql / Hangfire instrumentation |
| OpenAPI | hand-maintained `openapi.json` | Microsoft.AspNetCore.OpenApi (+ Swashbuckle.AspNetCore.SwaggerUI or Scalar.AspNetCore, Development only) |
| Proxy (temporary) | — | Yarp.ReverseProxy |
| Resilience | custom timeouts | Microsoft.Extensions.Http.Resilience |
| Time | Date + custom gym-day | NodaTime |
| Tests | vitest, playwright | xUnit v3, FluentAssertions 7.x or a licensed v8 (or AwesomeAssertions), Testcontainers.PostgreSql, Microsoft.AspNetCore.Mvc.Testing, NetArchTest.Rules, Bogus; Playwright unchanged |
| Mapping | — | none (explicit projections). AutoMapper intentionally avoided (license) |

All versions are pinned centrally in `server/Directory.Packages.props` at implementation time to the latest stable releases compatible with .NET 10.

## 5. External systems

| System | Current | Target | Change |
| --- | --- | --- | --- |
| PostgreSQL | Supabase-hosted | PostgreSQL 17 (managed or container) | Hosting only. Schema preserved |
| Auth provider | Supabase Auth | In-house (ASP.NET Core) | Hash migration (bcrypt → PBKDF2 on login) |
| Scheduler | Supabase Cron | Hangfire | Same routine, same cadence |
| CSV function | Supabase Edge (Deno) | In-process service | Same importer role and routines |
| Hosting | Cloudflare Workers + Hyperdrive | Docker + nginx | New infrastructure |
| TimeWatch iDMS | HTTP | HTTP | Same API. Network path depends on hosting |
| Stripe / Razorpay / generic webhooks | inbound HMAC | inbound HMAC | Same URLs and signatures |
| SMS / WhatsApp / email providers | outbound signed HTTP | outbound signed HTTP | Same signatures and backoff |
| GitHub Actions | CI | CI/CD | Extended workflows |
