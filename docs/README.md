# Forge documentation

Forge runs today as **one Next.js 16 app (UI + `/api/v1` BFF) on Supabase**, hosted on Cloudflare Workers. A .NET 10 backend in `server/` is being built alongside it (strangler fig; 1 of 163 operations so far). Start with the root [`CLAUDE.md`](../CLAUDE.md).

## Documents

| Document | Read it for |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the running system works: layers, request lifecycle, data flows, decisions, technology stack, dependencies |
| [business-domains.md](business-domains.md) | Domains, tables, workflows and business rules |
| [context-loading-guide.md](context-loading-guide.md) | What to read first and how to find code cheaply (for people and AI sessions) |
| [FORGE_SPEC.md](FORGE_SPEC.md) | Product specification; grep requirement IDs (`FR-*`, `AC-*`, `D-*`) |
| [openapi.json](openapi.json) | HTTP contract; `npm --prefix client run gen:api` regenerates the frontend types |
| [SUPABASE_CLOUDFLARE.md](SUPABASE_CLOUDFLARE.md) | Setting up Supabase and deploying the Worker; backup and restore |
| [HTTPS_DEPLOYMENT.md](HTTPS_DEPLOYMENT.md) | Custom domains, Cloudflare Tunnel, Caddy and nginx in front of Forge |
| [RUNBOOK.md](RUNBOOK.md) | Releases (Deploy workflow), rollback, incidents, credential and key rotation |
| [migration/](migration/README.md) | The .NET migration: status, roadmap, architecture, API, data and jobs, security, cost, deployment, risks |

## Folder map

The repo is small (~213 tracked files). Almost all on-disk size is ignored build output and dependencies — skip these: `client/node_modules/`, `client/.next*/`, `client/.open-next/`, `.wrangler/`, `client/test-results/`, `client/playwright-report/`, `supabase/.temp/`, `*.tsbuildinfo`.

### Top level

| Path | Purpose |
| --- | --- |
| `package.json` | Root script proxy — every script runs `npm --prefix client …` |
| `client/` | The whole application (Next.js UI + `/api/v1` BFF + Cloudflare Worker build) |
| `supabase/` | Database migrations, edge function, recovery SQL, local Supabase `config.toml` (Postgres 17) |
| `docs/` | Architecture, spec, OpenAPI contract, runbooks, status/decision ledgers |
| `deploy/` | Self-hosted HTTPS configs: `caddy/`, `nginx/` (LAN + public), `cloudflare/cloudflared-config.yml` (tunnel → `127.0.0.1:3000`) |
| `.github/` | `workflows/ci.yml` (Next.js checks + browser acceptance), `backend.yml` (.NET), `deploy.yml` (manual release + rollback), `dependabot.yml` |
| `server/` | .NET 10 migration backend (`Forge.slnx`); see `docs/migration/` |
| `.env`, `.env.local` | Local secrets (git-ignored) — never read into docs or commit |

### `client/`

| Path | Purpose |
| --- | --- |
| `next.config.ts` | Security headers/CSP, cache rules |
| `wrangler.jsonc`, `open-next.config.ts` | Cloudflare Worker / OpenNext config |
| `vitest.config.mts`, `playwright*.config.ts` | Unit and E2E test config (`playwright.server.config.ts` = live server mode) |
| `AGENTS.md` | Auto-managed Next.js agent notice: read `node_modules/next/dist/docs/` before using Next APIs |
| `scripts/` | Operator CLIs: `supabase-setup.mjs` (roles + setup token), `backup.mjs` (encrypted backup/restore), `cloudflare.mjs` (build/preview/verify/deploy), `encrypt-health-data.mjs` (health-data backfill/re-key), `dev-demo.mjs` |
| `public/` | PWA: `sw.js`, `manifest.webmanifest`, `_headers`, icons |
| `e2e/` | Playwright suites: `m1-demo`, `m2-server`, `m3-operations`, `m4-branch-isolation` (cross-branch access) |

### `client/src/`

| Path | Purpose | Key entry points |
| --- | --- | --- |
| `app/layout.tsx` | Root layout, providers (session, demo store, theme, preferences) | — |
| `app/api/v1/[...path]/route.ts` | **Single API entry point** → `dispatch()` | ★ |
| `app/api/health/route.ts` | Liveness probe (no DB) | |
| `app/(auth)/` | `/login`, `/setup` | |
| `app/(operations)/` | `/overview`, `/members` (+`[id]`, `history`, `import`, `new`), `/enroll`, `/attendance`, `/classes` | `members/[id]/page.tsx` (thin router → `components/members/member-detail-server.tsx` / `member-detail-demo.tsx`) |
| `app/(revenue)/` | `/billing` (+invoices/payments detail), `/plans`, `/renewals`, `/leads`, `/expenses` | |
| `app/(training)/` | `/trainers`, `/workouts`, `/assessments`, `/inventory`, `/assets`, `/announcements` | |
| `app/(admin)/` | `/accounts`, `/audit`, `/retention`, `/admin/reconciliation`, `/insights`, `/reports`, `/settings/[section]`, `/my-account` | |
| `app/(portal)/portal` | Member/trainer self-service portal | |
| `app/(system)/` | `/403`, `/404`, `/offline` | |
| `components/layout/app-shell.tsx` | Navigation, role-aware shell, branch switcher | ★ |
| `components/dashboard/command-center.tsx` | Overview KPIs/command center | |
| `components/members/panels/` | Members-list workspace panels (enroll receipt, attendance, renewals, account, issues), re-exported by `member-workspace-panels.tsx` | |
| `components/settings/settings-hub.tsx` | Settings hub incl. biometrics + providers panels | |
| `lib/auth/session-context.tsx` | `SessionProvider`, `useSession`, `apiFetch`, CSRF store | ★ |
| `lib/api/schema.d.ts` | **Generated** from `docs/openapi.json` — do not hand edit | |
| `lib/customization/preferences.tsx` | Workspace/desk preferences, role presets | |
| `lib/data/mode.ts` | `demo` vs `server` mode switch | |
| `demo/demo-store.tsx` | In-browser demo backend | |
| `server/api/` | Dispatcher, router, registry, context, input validation, pagination, problems, `workspaces.ts` (aggregated screen reads) | `dispatch.ts`, `registry.ts` ★ |
| `server/features/` | Domain route modules (see business-domains.md) | |
| `server/features/identity/` | `routes.ts`, `session.ts`, `credentials.ts`, `mfa.ts` | `session.ts` ★ |
| `server/domain/` | `access.ts` (roles), `dates.ts` (gym days) | |
| `server/services/` | `audit.ts`, `idempotency.ts` | |
| `server/platform/` | DB, Supabase, crypto (incl. `health-crypto.ts`), SSRF guard, biometric device client | `postgres.ts` ★ |
| `styles/globals.css` | Tailwind v4 tokens, Liquid Glass themes | |
| `__tests__/server/`, `__tests__/ui/` | Vitest suites (contract, security, scale, biometrics, UI) | `api-contract.test.ts` |

### `supabase/`

| Path | Purpose |
| --- | --- |
| `migrations/20261207000100_forge_schema.sql` | Base schema (all core tables, constraints, grants) — largest SQL file |
| `migrations/…0200_server_auth.sql` … `…0800_auth_password_operations.sql` | Auth binding, member ops, membership lifecycle routines, privacy/reconciliation, CSV import roles/routines, cron schedule |
| `migrations/20261209000100…0400` | Security hardening, scale (maintenance checkpoints), M5 biometrics, M5 providers/integrations |
| `functions/forge-csv-preview/index.ts` | Deno edge function for CSV preview |
| `recovery/replay-tombstones.sql` | Post-restore privacy replay |

## Documentation review (2026-12-13)

Every Markdown file was read and checked against the code. "Implemented" means the thing the document describes or plans exists and is tested; plans that are partly done say what is missing. 51 files became 23. Documents about the removed ASP.NET backend and the pre-build plan were deleted; they remain in git history (`git show e687849:docs/<file>`).

### Top-level documents

| File | What it is | Implemented? | Outcome |
| --- | --- | --- | --- |
| `README.md` (root) | Project front page | Yes; its "switch a laptop to `nextjs-supabase`" section was stale | Kept, stale section replaced |
| `CLAUDE.md` | Repository guide | Yes | Kept, links updated |
| `client/AGENTS.md` | Next.js notice, auto-written by `next dev` | n/a | Kept (regenerated by Next) |
| `docs/README.md` | Index | — | Rewritten (this file) |
| `docs/ARCHITECTURE.md` | Running system | Yes, accurate | Kept; gained MFA, encryption and workspace reads |
| `docs/technology-stack.md` | Stack list | Yes, except `zod` (removed) | **Merged** into ARCHITECTURE §6 |
| `docs/dependency-map.md` | Runtime and module dependencies | Yes | **Merged** into ARCHITECTURE §7 |
| `docs/folder-map.md` | Folder guide | Yes, sizes stale after component splits | **Merged** into this file (Folder map) |
| `docs/business-domains.md` | Domains and rules | Yes | Kept (MFA wording updated) |
| `docs/context-loading-guide.md` | Retrieval guide | Yes | Kept (sizes and paths updated) |
| `docs/FORGE_SPEC.md` | Product spec | Implemented by the BFF (M0–M5); not re-verified line by line | Kept |
| `docs/SUPABASE_CLOUDFLARE.md` | Setup and deploy | Yes | Kept |
| `docs/HTTPS_DEPLOYMENT.md` | Proxies and TLS | Yes | Kept |
| `docs/RUNBOOK.md` | Operations | Yes (Deploy workflow, health keys, MFA reset added) | Kept |
| `docs/ACCEPTANCE.md` | Acceptance index | **No**: marks all 145 tests "verified" by .NET test files deleted with the old backend | **Deleted** (criteria remain in `FORGE_SPEC.md`) |
| `docs/TECHNICAL_RISK_REGISTER.md` | Pre-build risk list (Nov 2026) | Obsolete (install .NET/Git, spec gaps before M0) | **Deleted** (current risks: `migration/RiskAssessment.md`) |
| `DECISIONS.md`, `STATUS.md`, `REQUIREMENT_TRACEABILITY_MATRIX.md`, `PROJECT_IMPLEMENTATION_PLAN.md` | Old ASP.NET ledgers and plan | Describe removed code; only the open `D-*` policy list was still true | **Deleted** (that list moved to `business-domains.md`) |

### `docs/migration` (29 files → index, tracker, 9 topic documents, 1 dated review)

| Former file | Implemented? (details in each section's status line) | Now in |
| --- | --- | --- |
| `README.md` | Index | Rewritten |
| `MigrationTracker.md` | Living status | Kept |
| `MigrationRoadmap.md` | Foundation (P1–P2) built, not deployed; waves not started | `Roadmap.md` |
| `RefactoringRoadmap.md` | R1, R4, R7, R8, R10 done; R11–R13 partly; R2/R3/R9 operator; R5/R6 open | `Roadmap.md` |
| `TechnicalDebtReport.md` | 10 of 20 fixed, 3 partly, 3 operator, 4 open | `Roadmap.md` |
| `CurrentArchitecture.md` | Accurate | `CurrentArchitecture.md` |
| `DataFlowAnalysis.md` | F1, F2, F4, F7 fixed; F5 waits for a migration; F3, F6 open | `CurrentArchitecture.md` |
| `TargetArchitecture.md` | Most foundation decisions implemented; T-01 (modules) and T-17 (SSRF port) not | `TargetArchitecture.md` |
| `DomainModel.md` | Design only | `TargetArchitecture.md` |
| `FolderStructureMapping.md` | Skeleton exists; module folders do not | `TargetArchitecture.md` |
| `FolderStructureImprovementPlan.md` | Mostly done | `TargetArchitecture.md` |
| `DependencyMap.md` | Partly (stale PBKDF2 and Http.Resilience lines corrected) | `TargetArchitecture.md` |
| `APIInventory.md` | Accurate (163 operations) | `Api.md` |
| `APIConsolidationPlan.md` | C1, C2 done; C4 started; C3, C5 not | `Api.md` |
| `ApiMigrationPlan.md` | Pipeline done; parity suite and waves not (stale "reject unknown properties" corrected) | `Api.md` |
| `ModuleCatalog.md` | 0 of 17 modules ported (stale PBKDF2 corrected) | `Api.md` |
| `FrontendIntegrationPlan.md` | Phase-1 items done; later phases not | `Api.md` |
| `DatabaseMigrationPlan.md` | Baseline adoption done; data move not | `DataAndJobs.md` |
| `DatabaseOptimizationPlan.md` | D3 done; D1/D2 written, not applied; D4 open | `DataAndJobs.md` |
| `HangfireMigrationPlan.md` | Worker and maintenance job done (off); cutover and other jobs not (stale `IJobScheduler` corrected) | `DataAndJobs.md` |
| `SecurityArchitecture.md` | Controls as marked; backlog items 1, 2, 4 done since | `Security.md` |
| `SecurityAudit.md` | 7 of 12 findings fixed or accepted; 2 operator; 1 deferred | `Security.md` |
| `CostOptimizationPlan.md` | Request consolidation done; hosting unchanged | `CostAndPerformance.md` |
| `PerformanceOptimizationPlan.md` | P1, P3 done; P2 not applied; P4 partly | `CostAndPerformance.md` |
| `DockerDeploymentPlan.md` | Images, Compose, nginx done; TLS/observability/production not | `Deployment.md` |
| `RiskAssessment.md` | Living register (R-24 resolved; R-02 corrected) | `RiskAssessment.md` |
| `FoundationReview.md` | Point-in-time; all findings resolved or accepted, evidence in the tracker | **Deleted** |
| `ProductionReadinessReport.md` | Point-in-time verdict | `reviews/2026-12-13-enterprise-review.md` |
| `ArchitectureAudit.md` | Point-in-time audit | `reviews/2026-12-13-enterprise-review.md` |
