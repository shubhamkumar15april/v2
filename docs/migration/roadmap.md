# Roadmap

Phases of the .NET migration, cleanup priorities and the technical-debt register.

Sections: Migration roadmap · Refactoring roadmap (by business impact) · Technical debt report.

## Migration roadmap

> **Status (2026-12-15):** P1–P2 built and tested, **not deployed**. P3–P8 code complete: all 163 BFF operations are ported to .NET modules behind `Forge:Migration:Modules:*` flags (only `/health` on), all 12 PL/pgSQL functions have C# ports with parity tests, and the new Media module (Bunny Stream, 8 operations) exists only in .NET. Still to do: browser suites through the .NET front door, flag flips per module, pg_cron → Hangfire cutover, PostgreSQL 17 move and Supabase exit (all need staging/production access). Live parity against a running BFF is not built (needs staging).

Strategy: **strangler fig** with a .NET front door (YARP fallback to the Next BFF), migrating module by module behind flags on the **same database**. Supabase is left last, then the legacy BFF is removed. Estimates assume 2–3 experienced .NET engineers + 1 QA/DevOps (part-time) and are **indicative** (± 30%).

| Phase | Name | Duration | Exit criteria |
| --- | --- | --- | --- |
| P0 | Decision and safety net | 2–3 wks | ADR for R-00 approved. Parity suite + golden snapshots green against the Next BFF. Crypto test vectors committed. Phase-0 confirmations closed (see §2) |
| P1 | Foundation and infrastructure | 2–3 wks | Solution skeleton, Compose stack (nginx, web, api, worker, postgres, migrator), CI/CD, Serilog/OTel, vanilla PG 17 baseline test, .NET deployed in front with **100% YARP passthrough** (zero behavior change) in staging and prod |
| P2 | Cross-cutting platform | 2–3 wks | Pipeline (§2 of Api), session validation (read-only, Supabase JWT binding), CSRF, rate limits, problem details, idempotency, ETag, cursor signer, audit, crypto services. All verified by tests against vectors |
| P3-A | Wave A: read-only modules | 1–2 wks | Health, reports, insights, overview, announcements and audit read served by .NET in prod ≥ 1 week |
| P3-B | Wave B: CRUD modules | 3–4 wks | Plans, trainers, renewals, classes, operations, leads |
| P3-C | Wave C: core lifecycle | 3 wks | Members, memberships (enrollment), portal |
| P3-D | Wave D: billing | 2–3 wks | Gate G2. Zero reconciliation incidents for 2 weeks |
| P3-E | Wave E: privacy and imports | 2 wks | Edge function retired. Importer role used by the API |
| P3-F | Wave F: biometrics and integrations | 3 wks | Connectors decrypt existing secrets. Webhooks verified with provider samples. Reminders dispatch via Hangfire |
| P4 | Hangfire cutover | 1 wk (overlaps P3) | `forge-maintenance` on Hangfire. pg_cron unscheduled. 24 h of clean runs |
| P5 | Wave G: identity, accounts, MFA | 3 wks | Gate G3. .NET issues sessions and the cookie JWT. Local password verification with bcrypt fallback (hashes copied from `auth.users` via a sync job while still on Supabase). Supabase Auth no longer called |
| P6 | Supabase exit | 1–2 wks | Gate G4. Data on PG 17 (managed or container). FK to `auth.users` dropped. Supabase read-only for 30 days |
| P7 | Hardening | 2 wks | Performance budgets met on A10.1. Pen-test of the new stack. DR rehearsal with `Forge.Tools` (including restoring a Node-made backup). Runbook rewritten |
| P8 | Decommission | 1 wk | Remove `apps/web/src/server`, `app/api/v1`, Supabase/OpenNext deps, YARP fallback, `supabase/` (archived). Docs and CLAUDE.md updated |

Total: **about 26–34 weeks** calendar (some phases overlap).

### Optimization track (runs alongside the waves)

| Item | Source | Status |
| --- | --- | --- |
| Member index cleanup (D1/D2) | DataAndJobs | Migration written and tested; apply with `supabase db push` |
| Argon2id hasher + Supabase bcrypt fallback | Security §4 | Implemented and tested in .NET; used at wave G |
| Aggregated reads: overview workspace, member workspace (C1/C2) | api.md | **Done in the BFF** (2026-12-13); port with waves A/C |
| Batched biometric ingestion (D3) | data-and-jobs.md | **Done** (parity test on old and new code) |
| Cross-branch BOLA sweep | security.md backlog #1 | **Done for the BFF** (`apps/web/e2e/m4-branch-isolation.spec.ts`); repeat per .NET wave |
| Fix the failing browser-acceptance CI job | RiskAssessment R-24 | **Root cause fixed** (CSRF loopback origin); confirm on GitHub |
| Report cost: daily rollups + Python analytics service (ADR 0009) | Owner request; FINDINGS round 9 | **Built locally, flag off** (2026-12-21): migration `20261221090000_analytics_rollups.sql` (apply with `supabase db push`), `apps/analytics`, insights summary behind `FORGE_ANALYTICS_INSIGHTS`. Next: run `forge-analytics schedule` next to the API host, set role passwords, flip the flag in staging; port the flag to the .NET Reports module (wave A) |

### 1. Work breakdown per module wave (repeat for each)

1. Freeze features for the module, and record any open bugs as "preserve" or "fix" decisions.
2. Port domain rules + unit tests (from the TS code and SQL; consult `FORGE_SPEC.md` IDs).
3. Port the application use cases + FluentValidation (message parity).
4. EF configurations / raw SQL ported verbatim; integration tests on Testcontainers.
5. Endpoints + OpenAPI annotations; contract diff clean.
6. Parity suite green against .NET; Playwright green on the Compose stack.
7. Staging flag ON for ≥ 1 week (shadow diff clean), then prod flag ON. Monitor error codes and latency.
8. Delete nothing from the Next BFF until P8 (rollback path).

### 2. Phase-0 confirmations (open questions to close with evidence)

1. List of response fields whose JSON type is string versus number (golden snapshots).
2. Exact Supabase JWT verification method available for the project (JWKS asymmetric keys vs legacy JWT secret) for coexistence session validation.
3. Whether any client other than the Next UI calls `/api/v1` (scripts, integrations). The webhook URL is known.
4. Production data volume and backup inventory (to size the P6 window).
5. The deployment target (single on-prem gym PC vs cloud VM vs container platform) → decides the LAN biometrics design and the managed-PG choice.
6. Test-library licensing decision (FluentAssertions 7.x vs licensed 8.x vs AwesomeAssertions).
7. ~~Whether reminder dispatch should become scheduled.~~ Decided 2026-12-24: yes, with door-punch fetch, every five minutes. Messages go out at any hour unless the branch has custom sending hours.

### 3. Definition of done (program)

- 161/161 operations served by .NET with parity. The Next app contains no server code. Playwright server + demo suites green.
- No Supabase dependency. PG 17 + Hangfire in production for ≥ 30 days with no Sev-1/2 incidents.
- Performance budgets met. DR restore rehearsed. Runbook, CLAUDE.md and docs updated.

### 4. Team guidance

- One module per PR series. Each PR carries its parity tests.
- Do not "improve" behavior during porting. Log improvement ideas as follow-up ADRs.
- The pre-`f5c50ed` .NET code is a **reference**, not a source: check every reused piece against current behavior.

---

## Refactoring roadmap (by business impact)

> **Status (2026-12-15):** Done: R1 (root cause), R4, R6 (all waves ported, flags off), R7, R8, R10 (written, not run). Mostly: R5 (every screen reads through `modules/<m>/api` with generated contract types; data-flow baseline 0; some screen-local view interfaces remain), R11, R12, R13. Operator: R2, R3, R9.

_Date: 2026-12-13. Ordered from highest business impact to lowest. "Owner" means who can unblock it._

| Pri | Item | Debt | Owner | Done when |
| --- | --- | --- | --- | --- |
| **R1** | Fix the browser-acceptance CI job and make it a required check | TD-01 | Engineer + **someone signed in to GitHub to read the log** | `Forge CI` green on main |
| **R2** | Apply the member index migration in production | TD-03 | Operator: `supabase db push --remote --dry-run`, then `supabase db push --remote` | Migration listed by `supabase migration list`; `pg_stat_statements` shows no new slow member queries |
| **R3** | Cloudflare rate-limiting rule on `/api/v1/auth/*`; verify Supabase uses asymmetric JWT signing keys | TD-07, S-05 | Operator | Rule active; JWKS endpoint lists an ES256/RS256 key |
| **R4** | Aggregated reads: `GET /overview/workspace`, `GET /members/{id}/workspace` (BFF first, with demo parity and `openapi.json`) | TD-04 | Engineer | Overview 7 → 1 and member page 6 → 1 requests; Playwright green |
| **R5** | Frontend uses generated `schema.d.ts` types; delete the 33 hand-written response types | TD-05 | Engineer | `tsc` green with no `Server*`/`Api*` response interfaces left in pages |
| **R6** | Port Wave A to .NET (reports, insights/overview, announcements read, branches read) and deploy .NET in front | TD-02 | Engineer | 10+ operations served by .NET with parity + contract tests |
| **R7** | Field-encrypt health assessments; MFA for managers + MFA-reset UI | TD-06, TD-20 | Engineer | Tests; RUNBOOK updated |
| **R8** | Batch biometric punch ingestion (behavioral test first) | TD-08 | Engineer | Query count per pull −35% or better, identical outcomes |
| **R9** | Log shipping + 3 alerts (5xx rate, maintenance staleness > 45 min, login-throttle spikes) | TD-15 | Operator | Alerts fire in a drill |
| **R10** | Deployment workflow (build, push, migrate, roll out, smoke, rollback) | TD-18 | Engineer | One-click release to staging |
| **R11** | Docs consolidation (46 → ~13 living docs + archive) | TD-14 | Engineer | TargetArchitecture §4 applied; links checked |
| **R12** | Split god components; shared test-support project; merge member-page load logic | TD-09, TD-13, TD-17 | Engineer | No component over ~600 lines; one copy of each test helper |
| **R13** | Pin Actions by SHA, Dependabot (npm, NuGet, Actions), image digests + Trivy | TD-16, S-10 | Engineer | Dependabot PRs arrive; CI scans images |

### Done in this review (verified)

| Item | Change | Verification |
| --- | --- | --- |
| Dead code | Removed `IJobScheduler` + `HangfireJobScheduler` (no callers, no tests) and the API's Hangfire client registration | Build 0 warnings; all .NET tests pass; architecture tests pass |
| Unused .NET packages | Removed `Microsoft.Extensions.Http.Resilience`, `FluentValidation.DependencyInjectionExtensions`, and `Hangfire.NetCore` from the API | Same |
| Unused frontend package | Removed `zod` (0 imports) | `lint`, `typecheck`, Vitest, production `next build` pass |
| **R4** aggregated reads | `GET /overview/workspace` and `GET /members/{id}/workspace` (`apps/web/src/server/api/workspaces.ts`): existing GET handlers run in-process on one connection after one authentication; each feed keeps its own `access` rule; optional feeds fail soft (`unavailable`), the primary feed fails hard; no query parameters accepted. Overview page 7 → 1 request, member page 6 → 1 on mount and 5 → 1 after each action. `openapi.json` + `schema.d.ts` updated (the committed `schema.d.ts` had drifted from the spec; regenerated) | 6 composer tests (roles, soft/hard failure, query isolation, header isolation, query guard, missing-route guard); contract test; demo mode unaffected (store-backed views). **Playwright server suite not run** (needs live Supabase) |
| **R8** biometric batching | `ingestPunches`: one `unnest` query for all (device, user) mappings, one `reconcile_member` per member (sorted, stable lock order), one `member_access_status` per (member, day); the prior check-in lookup stays per punch | New Vitest: identical classification counts on the original and the new code; original fails the query-count test, new passes. For a 200-punch pull from 50 members on one day: 1,000 → 501 queries before attendance writes (−50%) |
| **R12** (part) shared test helpers | `apps/api/tests/Forge.Testing/Database/ForgeTestDatabase.cs` (container, migrate, role passwords, `ExecuteAsync`/`ScalarAsync`, session/branch seeding) and `Shared/Vectors/ParityVectors.cs`, linked into the suites; three fixtures and two vector loaders removed | 171/171 .NET tests; `dotnet format --verify-no-changes` clean |
| **R13** (part) supply chain | Actions pinned by commit SHA; `.github/dependabot.yml` (npm, NuGet within 10.0.x / FluentAssertions 7.x, Actions, Docker); `npm audit --audit-level=high` gate; Trivy scan of all four images (fails on fixable CRITICAL); runtime web image ships without npm/corepack | `actionlint` clean; local Trivy: 0 CRITICAL in all images; web image 22 HIGH → 0. **Not done:** pinning base images by digest |
| **R7** health encryption | `assessments` health data encrypted with AES-256-GCM (`frg_hd1`, Security §6): HKDF-derived key separate from MFA/CSRF keys, optional rotation ring, AAD bound to branch/member/assessment, notes inside the envelope; legacy rows read unchanged; `apps/web/scripts/encrypt-health-data.mjs` (dry run / `--apply` / `--rekey`) with set-based batches | 8 Vitest tests (round trip, nonce, row binding, legacy rows, rotation, key separation, script interop both ways). **Backfill not run** (operator, after deploy) |
| **R7** manager MFA + MFA-reset UI | Managers can enroll TOTP (`/auth/mfa/setup|verify` → `management`); Settings shows the MFA card to Managers; `/users` returns `mfaEnabled`; Accounts → **Reset MFA** (Owner, step-up with own password + code) | 3 route-access tests; typecheck/lint. Mandatory manager MFA is a policy decision (not enforced) |
| **R10** deploy workflow | `.github/workflows/deploy-web.yml`: manual dispatch per GitHub environment; verify → migrations dry run (apply opt-in) → OpenNext build → `wrangler deploy` → smoke test (health, login page, 401) → automatic `wrangler rollback` to the previous version on failure; rollback-only mode | `actionlint` clean. **Never run** (needs the environment secrets listed in the file) |
| **R12** (part) god components | Member detail page 1,799 → 15 lines (`components/members/member-detail-server.tsx` 1,284, `member-detail-demo.tsx` 534); `member-workspace-panels.tsx` 2,262 lines → 5 panel files + shared `types.ts` behind the same import path | Pure moves; lint/typecheck clean; demo Playwright suite (see Verify) |
| **R11** docs consolidation | 51 Markdown files → 23: merged duplicates, corrected stale statements, deleted the old-backend ledgers and resolved reviews (in git history at `e687849`); per-file review in `docs/README.md` | All relative links checked |

Earlier in this program (also verified): member index cleanup migration, Argon2id hasher, Data Protection key ring encryption, foundation test suites.

---

## Technical debt report

> **Status (2026-12-15):** Fixed: TD-01 (pending a GitHub run), TD-04, TD-06, TD-08, TD-10, TD-12, TD-13, TD-16, TD-17, TD-18, TD-19, TD-20. Partly: TD-02 (code ported, flags off), TD-05, TD-09, TD-11, TD-14. Operator: TD-03, TD-07, TD-15.

_Date: 2026-12-13. Impact: business consequence if left. Effort: S < 1 day, M 1–3 days, L 1–2 weeks, XL > 2 weeks._

| # | Debt | Evidence | Impact | Effort | Status |
| --- | --- | --- | --- | --- | --- |
| TD-01 | **E2E gate red since the Next.js/Supabase migration** | CI history: browser acceptance green only at `2a41243` and earlier (old .NET backend); every later run failed | High: UI regressions ship unseen | M (needs the job log) | Open, blocked on log access |
| TD-02 | **Migration stalled at the foundation**: 1/161 operations on .NET; two backends to maintain | the enterprise review §0 | High: double cost for every cross-cutting change | XL (waves A–G) | **Partly fixed**: 163/163 operations ported behind flags (off); flips, cutovers and BFF deletion remain |
| TD-03 | Member index migration written but not applied | `infra/supabase/migrations/20261213000100_member_index_cleanup.sql` | Medium: ~50% slower member writes, ~35 MB wasted per 20k members | S (`supabase db push`) | Waiting on operator |
| TD-04 | Chatty screens (overview 7 requests, member page 6) | CurrentArchitecture F1/F2 | Medium: latency, Worker invocations, DB sessions | M | **Fixed** (aggregated workspace reads) |
| TD-05 | 33 hand-written frontend response types; generated `schema.d.ts` used by 1 file | the enterprise review §2 | Medium: silent contract drift | M | **Partly fixed**: module `api/` files use generated contract types; data-flow baseline 0 |
| TD-06 | Health data not field-encrypted | Security S-02 | High in a breach | M | **Fixed** (`frg_hd1`; backfill is an operator step) |
| TD-07 | Per-isolate rate limiting | Security S-03 | Medium | S (edge rules) | Done in code 2026-12-23 (`worker/rate-limit.ts`); active from the next deploy |
| TD-08 | Biometric ingestion N+1 | DataAndJobs D3 | Medium for gyms using devices | M | **Fixed** (batched ingestion) |
| TD-09 | God components (1.3k–2.3k lines) | the enterprise review §2 | Medium: review and onboarding cost | L | Open |
| TD-10 | No frontend request cache | CurrentArchitecture F3 | Low–medium | M | **Fixed**: `apiFetch` 10 s read cache, cleared on every write |
| TD-11 | Speculative .NET foundation without callers | the enterprise review §2 | Low: carrying cost | S | **Partly fixed**: dead scheduler, Hangfire client and unused packages removed; the rest is tested contract code awaiting modules |
| TD-12 | Unused dependencies (`zod`, Http.Resilience, FluentValidation DI) | the enterprise review §2 | Low | S | **Fixed** |
| TD-13 | Duplicate test helpers (session seeding ×3, vector loader ×2) | TargetArchitecture §3 | Low | S | **Fixed** (`Forge.Testing`) |
| TD-14 | 46 Markdown docs with overlaps; historical .NET ledgers beside current docs | TargetArchitecture §4 | Low–medium: onboarding confusion | S | Open |
| TD-15 | No log shipping, dashboards or alerts | Security A09 | Medium: incidents found late | M | Open |
| TD-16 | Actions pinned by tag; Node 20 action deprecation | Security S-07 | Low | S | **Fixed** (SHA-pinned, Dependabot) |
| TD-17 | Member page duplicates its load logic | CurrentArchitecture F7 | Low | S | **Fixed** |
| TD-18 | No deployment pipeline (build/push/deploy) | `.github/workflows` | Medium: manual releases | M | **Fixed** (written; never run) |
| TD-19 | SSRF guard not yet ported to .NET | Security A10 | Blocks Integrations/Biometrics waves | M | **Fixed**: SSRF guard ported; Integrations and Biometrics clients use it |
| TD-20 | Manager MFA and the MFA-reset UI missing | Security S-04, Api | Medium | M | **Fixed** |

**Totals:** 20 items. 2 fixed in this review, 1 waiting on an operator action, 17 open (5 high or medium-high).
