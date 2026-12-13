# Enterprise review (2026-12-13)

Point-in-time production-readiness verdict and architecture audit. Current status lives in MigrationTracker.md.

Sections: Production readiness report · Architecture audit.

## Production readiness report

> **Status (2026-12-13):** Point-in-time verdict (2026-12-13, before the follow-up work). Superseded items are tracked in MigrationTracker.md.

_Date: 2026-12-13. Two systems are assessed separately, because only one of them is in production._

### 1. Scores

| Dimension | Production system (Next.js BFF + Supabase) | .NET backend | Basis |
| --- | --- | --- | --- |
| Migration completion | — | **0.6%** of operations; **~15%** of the program (blueprint, foundation, optimization track) | 1/161 operations; MigrationTracker |
| Architecture quality | 70 | 65 | Clean single pipeline and branch scoping (BFF); clean layering but speculative and nearly empty (.NET); hybrid coexistence adds complexity |
| Security | 72 | 75 (foundation) | ../Security.md |
| Performance | 65 | 80 (pipeline only) | Chatty screens, N+1 ingestion, unapplied index fix (BFF); p95 30–35 ms measured (.NET pipeline) |
| Scalability | 65 | 60 | Workers scale out, but rate limits are per isolate and DB is single-region; .NET is designed for one instance until Redis is added |
| Maintainability | 55 | 70 | God components, 33 duplicate DTOs, 46 docs, two backends (BFF); small, tested, analyzer-clean code (.NET) |
| Cost efficiency | 75 | 70 | Serverless near the cost floor; duplicate indexes; chatty screens |
| **Production readiness** | **68** | **20** | See §2 |

**Combined Architecture Quality Score: 66/100.** Security 72, Performance 68, Scalability 62, Maintainability 58, Cost Efficiency 73. These are critical, evidence-based judgements, not measurements; each one is justified in the linked documents.

### 2. Readiness checklist

| Check | BFF (production) | .NET |
| --- | --- | --- |
| Serves all business functions | ✅ | ❌ (Health only) |
| Authentication/sign-in | ✅ | ❌ no sign-in endpoints |
| Automated test gate green | ❌ **browser acceptance red since the Supabase migration** | ✅ backend workflow green |
| Load/latency verified on A10.1 data | ❌ | 🟡 pipeline only |
| Backups + restore drill | 🟡 tooling + runbook; drill not evidenced | 🟡 same tooling |
| Monitoring and alerting | ❌ no alerts | ❌ no exporter configured |
| Deployment pipeline | 🟡 scripted Cloudflare deploy, manual | ❌ images only |
| Rollback | ✅ Worker versions | ✅ module flags + YARP fallback |
| Security review | ✅ (this round) | ✅ |
| Runbook | ✅ | ✅ |

### 3. Verdict

- **The production system can keep running**, but it is operating without a working e2e gate and without alerting. Fix those two first (Roadmap R1, R9).
- **The .NET backend is not production-ready and should not be put in front of production yet.** It is ready to receive its first business modules: the pipeline, security, persistence, jobs and containers underneath them are verified.

### 4. Complete issue list (by category)

**Missing implementations:** 160 operations on .NET; DDD aggregates; EF mappings for 60 tables; .NET sign-in, refresh-token families, MFA endpoints; SSRF guard (.NET); caching (reference data, conditional GET, frontend query cache); Redis (by decision); Hangfire cutover from pg_cron; reminder/erasure/biometric jobs; deployment workflow; alerting.

**Architecture issues:** hybrid coexistence path (two pipelines on proxied calls); ~40% of the .NET foundation has no caller yet; frontend has no data layer; god components.

**Security issues:** S-01 … S-12 in ../Security.md (top: red e2e gate, plaintext health data, per-isolate rate limits, no manager MFA, possible HS256 network verification).

**API issues:** two chatty screens (13 calls → 2 planned); 12 UI-less operations (UI gaps); no conditional GETs. No duplicate or obsolete endpoints.

**Folder structure issues:** compile-linked test helpers; doc sprawl; historical .NET ledgers beside current docs; no `Contracts` project (correctly deferred).

**Data flow issues:** F1–F7 in ../CurrentArchitecture.md.

**Performance bottlenecks:** member writes (−50% fix pending deployment); duplicate-phone check (11.7 ms, fix pending); punch ingestion N+1; per-request claims verification if HS256; 7-request dashboard.

---

## Architecture audit

> **Status (2026-12-13):** Point-in-time audit (2026-12-13). Its dead-code findings were acted on; the migration-state facts (1 of 161 operations) remain true.

_Date: 2026-12-13 · commit e687849 + working tree · every status below was checked in the code, not taken from earlier documents._

### 0. Correcting the premise

The review brief states that "this project has already been migrated" and lists Redis in the stack. **Neither is true:**

| Claim | Evidence | Reality |
| --- | --- | --- |
| Migrated to .NET | `grep MapGet/MapPost… apps/api/src/Host/Forge.Api/Modules` → 1 endpoint; BFF registry → 161 | **1 of 161 operations (0.6%)** run on .NET. Production is still Next.js + Supabase on Cloudflare Workers |
| EF Core data layer | `Persistence/Configurations/*` → 2 configurations | 2 of 62 tables mapped (`audit_events`, `data_protection_keys`) |
| DDD domain | `apps/api/src/BuildingBlocks/Forge.Domain` | 5 types (`Roles`, `Money`, `GymCalendar`, `PasswordPolicy`, `AuthenticatedSession`); **no aggregates or entities** |
| Redis | no reference in `apps/api/src`, `infra/proxy/`, `apps/web/` | **Not used, by decision** (CostAndPerformance: no Redis until more than one API instance) |

The audit below covers what exists: the production TypeScript system and the .NET foundation.

### 1. Migration verification

| Item | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Clean Architecture | **Partial** | 7 projects (`apps/api/src/Forge.*`); `tests/Forge.Architecture.Tests/LayeringTests.cs` enforces dependency direction (6 rules, passing) | Layers exist; almost no business code flows through them |
| DDD | **Missing** | `../TargetArchitecture.md` defines contexts and aggregates; `Forge.Domain` has none of them | Aggregates arrive with each module port |
| SOLID | **Partial** | Small single-purpose classes (`CsrfProtector`, `SessionAuthenticator`, `BurstThrottle`); DI everywhere | `ForgeEndpointPipelineMiddleware` mixes guards, rate limiting, CSRF, authentication and exception handling (SRP pressure). Acceptable while it mirrors `dispatch.ts`; split once modules land |
| Modular design | **Partial** | `IForgeModule`, `ModuleRegistry`, per-module flags | One module (Health) |
| JWT authentication | **Partial** | `Security/Tokens/AccessTokenService.cs`, `ForgeAuthenticationHandler.cs`; tests `AuthenticationModesTests` | Off by default; no sign-in/refresh endpoints on .NET |
| Authorization policies | **Complete (foundation)** | `Api/Auth/ForgeAccess.cs`, `ProblemAuthorizationResultHandler.cs`; role tests in `PipelineParityTests` | Applied to 1 real endpoint |
| Hangfire | **Partial** | `Forge.Worker/Program.cs`, `Infrastructure/Jobs/MaintenanceJob.cs`; `WorkerHostTests` | 1 job, **disabled by default**; pg_cron still runs production maintenance |
| PostgreSQL optimization | **Partial** | `infra/supabase/migrations/20261213000100_member_index_cleanup.sql` (measured) | **Not applied to production**; N+1 in punch ingestion unfixed |
| Dockerization | **Complete** | `infra/docker/Dockerfile.dotnet`, `Dockerfile.web`, `infra/docker/compose.yaml`; images built; clean smoke run | Web + nginx not exercised together; no TLS in Compose |
| Logging | **Complete** | Serilog JSON with correlation ids (`Hosting/ForgeApiHostingExtensions.cs`, `Pipeline/CorrelationMiddleware.cs`) | No log shipping configured |
| Validation | **Complete (foundation)** | `Application/Common/Input.cs`, `Api/Pipeline/JsonBody.cs`, `Infrastructure/Options/ForgeOptionsValidator.cs` | Only the options validator is a FluentValidation validator |
| Error handling | **Complete** | `Pipeline/ForgeExceptionHandler.cs`, `Problems/ProblemResponses.cs`; parity tests | — |
| API versioning | **Partial** | `/api/v1` path prefix | No version negotiation or deprecation policy. Sufficient for one first-party client |
| Swagger / OpenAPI | **Complete** | `/openapi/v1.json`, Swagger UI (dev); `ContractDiffTests` | Contract-checked for 1 operation |
| Security controls | **Partial** | ../Security.md matrix | See ../Security.md |
| Caching | **Missing** | Only `IMemoryCache` for JWT session rechecks | No reference-data cache, no conditional GETs, no frontend query cache |
| Testing | **Partial** | 171 .NET tests; 60 Vitest; Playwright suites | **The browser acceptance job has never passed since the Next.js/Supabase migration** (CI history: green only at `2a41243` and earlier, which tested the old .NET backend) |
| CI/CD readiness | **Partial** | `.github/workflows/ci-web.yml`, `backend.yml` (green on GitHub) | No deployment workflow; the e2e gate is red |

### 2. Architecture findings

#### Service boundaries and dependency flow
- **Good:** one deployable per runtime; no circular project dependencies (architecture tests); cross-cutting concerns (auth, CSRF, errors, correlation, rate limits) are centralised in one pipeline in both backends.
- **Hybrid complexity is the biggest structural risk.** During coexistence a request may travel browser → nginx → .NET → YARP → Next.js BFF → Supabase. That is the most complex shape the system will ever have. It costs one extra network hop per proxied request and two codebases to change for every cross-cutting fix. **Do not deploy .NET in front of production until the first business module is ready;** today it would add a hop and serve only `/health`.

#### Over-engineering (speculative generality)
About **40% of the .NET foundation has no production caller**. It is staged for modules not yet ported:

| Component | Production callers | Verdict |
| --- | --- | --- |
| `IJobScheduler` / `HangfireJobScheduler` + Hangfire client in the API | 0, and no tests | **Remove** (implemented in this review) |
| `Money` value object | 0 | Keep (Billing needs it), but write no more speculative domain types |
| `IIdempotencyService`, `IKeysetCursorCodec`, `IAuditWriter`, `IPasswordHasher`, `MfaSecretProtector`, `ConnectorSecretProtector`, `JsonBody`, `ValidationExtensions` | 0 | **Keep**: each is tested and pins a byte-exact or behaviour-exact contract with the BFF that modules depend on |
| `Microsoft.Extensions.Http.Resilience`, `FluentValidation.DependencyInjectionExtensions` | 0 | **Remove** (implemented) |

**Rule going forward:** no new foundation code without the module that needs it in the same change.

#### Under-engineering
- **Frontend data layer.** Pages call `apiFetch` imperatively with no request cache. Static lists (plans, trainers) are refetched per screen and after every action; the overview fires 7 requests and the member page 6 (../CurrentArchitecture.md).
- **Duplicate frontend DTOs.** The contract-checked `src/lib/api/schema.d.ts` is imported by **1 file**; **33 hand-written response types** redeclare the same shapes (`ServerTrainerOpt` ×4, `ServerPlan` ×2, `ServerMemberProfile` ×2 …). Contract drift will not be caught by the compiler.
- **God components.** `member-workspace-panels.tsx` (2,262 lines), `members/[id]/page.tsx` (1,843), `app-shell.tsx` (1,626), `settings-hub.tsx` (1,481), `members/page.tsx` (1,443), `demo-store.tsx` (1,339), `command-center.tsx` (1,303).
- **No observability backend.** OpenTelemetry is wired but exports nowhere; there are no dashboards or alerts.

#### Duplication
| Kind | Where | Verdict |
| --- | --- | --- |
| Business logic TS ↔ .NET | Pipeline, sessions, CSRF, crypto exist in both | Intentional and transitional; guarded by parity vectors. Ends when `apps/web/src/server` is deleted |
| Business logic within TS | Member page: `loadProfile` and the mount effect fetch the same data with different code | Merge (Roadmap) |
| DTOs | 33 hand-written frontend types vs generated types | Replace with generated types |
| APIs | 0 duplicate operations; the three "export" operations serve different actors | Keep (Api) |
| Repositories | None (SQL per feature; EF for 2 tables) | — |
| Test helpers | Session seeding SQL in 3 test projects; `ParityVectors` loader in 2 | Extract a shared test-support project |
| Documentation | 46 Markdown files across `docs/` (17) and `docs/migration/` (29), several overlapping (two cost plans, two security docs, historical .NET ledgers) | Consolidate (TargetArchitecture §4) |

#### Dead code and unused dependencies (verified)
- .NET: `IJobScheduler`, `HangfireJobScheduler`, the API's `AddHangfire` client, `Microsoft.Extensions.Http.Resilience`, `FluentValidation.DependencyInjectionExtensions`. **Removed in this review.**
- Frontend: `zod` has zero imports. **Removed in this review.**
- 12 BFF operations have no UI caller, but they are **UI gaps, not dead code** (../Api.md).

### 3. Verdict

The **production system** (Next.js BFF + Supabase) is a reasonably well-built, security-conscious monolith. Its main weaknesses are a red e2e gate, chatty screens, duplicate frontend types and very large components.

The **.NET backend** is a well-tested foundation, not a migrated system. It is not production-grade *as a replacement* yet. The fastest path to value is to stop adding foundation and port Wave A modules.
