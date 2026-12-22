# Forge — repository guide

## Purpose
Multi-branch gym business-management app: members, memberships/plans, billing ledger, check-ins, classes, trainers, leads, privacy/retention, reports, member portal, plus optional biometric devices and payment/messaging connectors.

## Reality check (read first)
- **Production today is Next.js (UI + `/api/v1` BFF) on Supabase**, hosted on Cloudflare Workers. The C# backend (`apps/api`) is not deployed. With default flags it serves **1 of 160** operations (`/health`); the other 159 are ported behind flags that are off: Identity (20, incl. accounts and MFA), Biometrics (15), Operations (15), Catalog (13), Portal (13), Billing (12, incl. reconciliation), Members (11), Organization (11), Classes (11), Leads (10), Integrations (10), Memberships (6), Privacy (5), Reports (3), Imports (2) and Workspaces (2). Media (8, Bunny Stream) is new and exists only in .NET (contract operations marked `x-forge-backend: dotnet`; the BFF answers 404). Production still runs every operation on the BFF. Don't describe the system as "migrated".
- **Target (approved, ADRs 0001–0008 in `docs/adr/`):**
  - C# / ASP.NET Core 10 API;
  - self-hosted PostgreSQL 17;
  - **no PL/pgSQL**: logic moves to C#;
  - Hangfire;
  - Next.js frontend only (static or SSR, decided later) on Cloudflare, with `/api/*` sent through a Worker and Cloudflare Tunnel to the API host;
  - Bunny Stream for exercise videos and on-demand classes;
  - Grafana Cloud for observability;
  - a Python analytics service (ADR 0009, an exception to C#-only) that reads only daily rollup tables, never the ledgers, on a request.
  The move is **module by module** behind flags.
- **Status:** `docs/migration/tracker.md`. **Priorities:** `docs/migration/roadmap.md`. **Docs index and folder map:** `docs/README.md`.
- No Redis (deliberate, until more than one API instance).

## Repository layout
Each app and test suite has a README with its folder map: `apps/web/README.md`, `apps/api/README.md`, `apps/analytics/README.md`, `infra/README.md`, `tests/e2e/README.md`, `tests/security/README.md`, `tests/performance/README.md`.
- `apps/web/`: Next.js 16 App Router.
  - `src/app/` is routes only: each `page.tsx` re-exports a screen.
  - `src/modules/<domain>/` holds `api/`, `screens/`, `components/`, `lib/` and an `index.ts` (public surface). A screen with server and demo variants is a dispatcher `screens/<x>-screen.tsx` plus `screens/<x>/{server-view,demo-view,shared}.tsx`. Keep files under ~800 lines (split along those seams, or move pure data into a `*-model.ts`).
  - `src/shared/` (ui, layout, navigation, routing, api client, auth/session, config, customization, lib, pwa, theme); `src/generated/` (API types); `src/demo/` (demo store).
  - `src/server/` is the **legacy BFF**, deleted once the .NET port completes.
  - `tests/` holds Vitest suites: `unit/` and `integration/`, folders mirroring `src/`; `scripts/` holds build, setup and lint helpers.
- `apps/api/`: `Forge.slnx`.
  - `src/Host/` (`Forge.Api`, `Forge.Worker`, `Forge.Tools`).
  - `src/BuildingBlocks/` (`SharedKernel` = ids, problems, money, calendar, roles; `Application`; `Modularity` = module contract; `Infrastructure`).
  - `src/Modules/Forge.Modules.<Name>/` (one project per domain).
  - `tests/`: `Unit/Forge.UnitTests` (no Docker), `Integration/Forge.IntegrationTests` and `Integration/Forge.Worker.IntegrationTests` (PostgreSQL 17), `Forge.Testing` (shared helpers).
- `apps/analytics/`: Python 3.13 reporting service (FastAPI, polars, DuckDB, xlsxwriter; uv-locked, own README). `forge-analytics rollup` refreshes the `analytics_*` rollup tables incrementally; `serve` answers the BFF from the rollups only (flag `FORGE_ANALYTICS_INSIGHTS`, SQL fallback); `schedule` runs both plus monthly xlsx exports. Design and measured cost: `docs/architecture/analytics.md`.
- `packages/api-contract/openapi.json`: the single HTTP contract.
- `tests/e2e/`: browser acceptance framework (Playwright, own `package.json`): `src/pages` page objects, `src/components`, `src/fixtures` (`app`, `api`, `data`, `signIn`, `a11y`, `apiWrites`), `src/data` (Excel provider + `{{placeholders}}`), `test-data/forge-e2e-data.xlsx`, specs in `tests/demo` and `tests/server`.
- `tests/security/`: black-box security tests (node:test, own `package.json`): headers, CORS, CSRF, request hardening, anonymous access to every contract operation (`src/public-operations.ts` is the reviewed public list), session management, brute-force throttling; OWASP ZAP scans (`zap/rules.tsv`) and a dependency audit.
- `tests/performance/`: Grafana k6 load tests in TypeScript (own `package.json`): smoke, load, stress, spike, soak scenarios over a read-only desk journey, with thresholds from the spec A10.2 budgets.
- `infra/`: `docker/` (Dockerfiles, compose), `proxy/` (nginx, caddy, cloudflared), `observability/` (Grafana dashboards and alerts), `supabase/` (migrations, pending, edge function, recovery; coexistence only).
- `docs/`: `architecture/`, `adr/`, `runbooks/`, `product/spec.md`, `migration/`, `audit/` (system audit records). Structure audit and open layout proposals: `docs/architecture/repo-structure-review.md`.

**Boundaries (enforced; don't work around them):**
- **Web (ESLint):** `app/` and modules import another module only via `@/modules/<name>`, never deep paths. UI code never imports `@/server`. `shared/`, `demo/` and `generated/` never import modules or routes.
- **API (`Forge.UnitTests/Architecture`):** building blocks never reference modules or hosts. Modules never reference hosts or each other. Module `Domain` code has no EF/HTTP/Hangfire. The host contains no feature endpoints.

## Important entry points
- **Legacy BFF:** `apps/web/src/app/api/v1/[...path]/route.ts` → `apps/web/src/server/api/dispatch.ts`.
  - Route list: `apps/web/src/server/api/registry.ts` (+ `workspaces.ts` screen reads). Route + Context types: `apps/web/src/server/api/context.ts`.
  - Auth/session/CSRF: `apps/web/src/server/features/identity/session.ts`. DB: `apps/web/src/server/platform/postgres.ts`.
- **.NET:** pipeline in `apps/api/src/Host/Forge.Api/Pipeline`. Module registration: `apps/api/src/Host/Forge.Api/Modules/ModuleRegistry.cs`. Module contract: `apps/api/src/BuildingBlocks/Forge.Modularity`.
- **UI:** data access `apps/web/src/shared/auth/session-context.tsx` (`useSession().apiFetch`); app shell `apps/web/src/shared/layout/app-shell.tsx`.
- **Schema:** `infra/supabase/migrations/20261207000100_forge_schema.sql` (+ later migrations).

## Commands (repo root; Node 24; Windows host — use `npm.cmd` in PowerShell if `npm` scripts are blocked)
- **Web:**
  - Install: `npm ci --prefix apps/web`. Dev: `npm run dev` (port 3000). Demo: `npm run start:demo`.
  - Render mode (ADR 0005): `npm run build` is server mode (SSR, BFF included); `npm run build:static` exports to `apps/web/out` (`FORGE_RENDER_MODE=static`, no route handlers, deployed with `wrangler.static.jsonc`). Detail pages use `?id=` routes (`/members/view?id=…`); security headers live only in `apps/web/security-headers.ts` (`npm --prefix apps/web run headers` regenerates `public/_headers`; lint checks it).
  - Check: `npm run verify` (lint incl. naming, file-name and data-flow checks → Prettier check → typecheck → Vitest → build); also `npm run lint`, `npm run format` (Prettier, config at repo root), `npm run typecheck`, `npm test` (or `npm run test:unit` / `test:integration`).
  - E2E (`tests/e2e`, install with `npm ci --prefix tests/e2e` and `npx playwright install chromium` there): `npm run test:e2e` runs the demo suite against a demo build (set `FORGE_DEMO_PORT` if port 3000 is busy, because Playwright reuses whatever listens there). `npm run test:e2e:server` needs local Supabase (`npx supabase --workdir infra start`), a server-mode build on 127.0.0.1:3005 (or `FORGE_E2E_BASE_URL`) and `FORGE_E2E_SETUP_TOKEN`. `npm run e2e:verify` lints the framework and validates the Excel data. Specs use page objects and fixtures from `@fixtures`, never raw `@playwright/test` or selectors; test data comes from the workbook.
  - Security (`tests/security`, `npm ci --prefix tests/security`): `npm run test:security` against a running server (`FORGE_SECURITY_BASE_URL`, default 127.0.0.1:3005; `FORGE_SECURITY_EMAIL`/`PASSWORD` enable the signed-in checks); `npm run security:zap` (ZAP baseline in Docker); `npm run security:deps`. Never point them at production.
  - Performance (`tests/performance`, `npm ci --prefix tests/performance`): `npm run perf:smoke|perf:load|perf:stress|perf:spike|perf:soak` (k6, or the `grafana/k6` image when k6 is not installed; `FORGE_PERF_BASE_URL`, `FORGE_PERF_EMAIL`/`PASSWORD`). Per-session and sign-in rate limits apply: 429s mean add sessions, not that the server is slow.
  - API types after a contract change: `npm --prefix apps/web run gen:api`.
- **API** (from `apps/api/`):
  - `dotnet tool restore` · `dotnet build Forge.slnx` · `dotnet test --solution Forge.slnx` (integration projects need Docker; `dotnet test --project tests/Unit/Forge.UnitTests` runs the unit tests alone) · `dotnet format Forge.slnx --verify-no-changes`.
  - New EF migration: `dotnet tool run dotnet-ef migrations add <Name> -p src/BuildingBlocks/Forge.Infrastructure -s src/Host/Forge.Tools -o Persistence/Migrations`. For `dotnet ef`, `-c` means `--context`; use `--configuration`.
- **Analytics** (`apps/analytics`; no Python on the host, so run in the uv image on the Supabase network): `docker run --rm --network supabase_network_forge -v "$PWD/apps/analytics:/app" -w /app -e UV_PROJECT_ENVIRONMENT=/venv ghcr.io/astral-sh/uv:0.9-python3.13-bookworm-slim uv run --frozen pytest` (add `-e FORGE_ANALYTICS_TEST_ADMIN_URL=postgresql://postgres:postgres@supabase_db_forge:5432/postgres` for the database tests, which roll back); `uv run --frozen ruff check . && uv run --frozen ruff format --check .`; cost benchmark `uv run --frozen python benchmarks/measure_cost.py` (local only, rolled back).
- **Docker:** `docker build -f infra/docker/Dockerfile.dotnet --target api|worker|tools .`; web image `infra/docker/Dockerfile.web`; analytics image `infra/docker/Dockerfile.analytics` (compose profile `analytics`); stack `infra/docker/compose.yaml`.
- **Releases:** `.github/workflows/deploy-web.yml` (manual: verify → migrations dry run → deploy → smoke → automatic rollback). Never run production migrations without the dry run.
- **DB (coexistence):** `npx supabase --workdir infra db push --remote --dry-run`, then without `--dry-run`.

## Database
- Schema `forge`, revoked from `anon`/`authenticated`. App role `forge_runtime`; importer `forge_importer`; worker `forge_jobs`; analytics reader `forge_analytics` (rollups only) and rollup writer `forge_rollup` (column grants on the sources). Migrations and setup use the admin URI.
- **During coexistence all DDL goes through `infra/supabase/migrations`** (production applies them with `supabase db push`). The .NET baseline embeds those files. EF migrations are only for tables .NET owns. Never edit an applied migration; add a new timestamped file.
- Every business table has `branch_id`; every query filters by the session's branch.
- `pg` returns `date`, `bigint`, `numeric` as **strings**. Money is integer minor units.
- **PL/pgSQL is being removed (ADR 0004).** All 12 functions are ported to C# (Memberships, Billing, Privacy, CsvImport modules and `ExpiryCleanupTask`) with parity tests in `apps/api/tests/Integration/Forge.IntegrationTests/Plpgsql`; the BFF and pg_cron still call the SQL versions, so the drop waits in `infra/supabase/pending/` (see its README). Don't add new database functions; change a function and its C# port together, with the parity test green. Keep declarative constraints, unique indexes and append-only `REVOKE`s.

## Conventions
- **Contract:** change `packages/api-contract/openapi.json` with the code. `ContractDiffTests` (.NET) and `api-contract.test.ts` (BFF) enforce it. Preserve JSON value types and problem `type` codes exactly.
- **Access:** role groups `owners`, `management`, `desk`, `staff` (`ForgeAccess` in .NET, `server/domain/access.ts` in the BFF). Every `{id}` lookup is branch-scoped. `tests/e2e/tests/server/70-branch-isolation.spec.ts` checks cross-branch access.
- **Input:** read bodies with `JsonBody.ReadAsync` + `Input.*` (.NET) or `server/api/input.ts` (BFF), with the exact current messages. Unknown JSON properties are **ignored**; never use strict typed binding. Phones go through `PhoneInput.Normalize` (parity-tested against `normalizePhone()`); timestamps come from the injected `IClock`, which has millisecond precision like JavaScript `Date` (keyset cursors depend on it).
- **Writes:**
  - One transaction, with the audit row inside it.
  - Money and enrollment writes use `Idempotency-Key`.
  - Mutable records use ETag + `If-Match`.
  - Ledgers are append-only: correct with void/refund/reallocation rows.
  - Use advisory locks where row locks are unavailable.
- **Security:** no CORS headers ever (one origin). Argon2id via `IPasswordHasher`. Outbound HTTP to user-configured hosts goes through the SSRF guard. Secrets are encrypted at rest. Keep crypto formats byte-exact: CSRF/cursor HMAC with `FORGE_APP_SECRET`, `frg_bio1/2`, the MFA envelope, `frg_hd1` health data (`docs/architecture/security.md` §6), `FRGBKP01`.
- **Performance:** no queries inside loops over request/device lists. Browser reads go through `apiFetch`'s 10 s memory cache (`shared/api/read-cache.ts`); every write clears it, and `{ fresh: true }` skips it. Every new index needs a query shown to use it (`EXPLAIN ANALYZE`).
- **Licensing:** no AutoMapper or MediatR. FluentAssertions stays on 7.x. Stay on .NET 10.0.x packages.
- **UI:**
  - Tailwind v4 tokens in `apps/web/src/styles/globals.css`; primitives in `src/shared/ui`.
  - Screens fetch through `apiFetch`, with no server-only Next APIs (keeps static export possible).
  - Keep demo-store parity for user-facing features.
- **TypeScript** strict, ESM, `@/` → `apps/web/src`. **C#** warnings are errors, analyzers on. `.editorconfig` governs whitespace.

## Porting a BFF module to .NET
1. Create `src/Modules/Forge.Modules.<Name>/` (Domain/, Application/, Infrastructure/, Endpoints/, `<Name>Module.cs` implementing `IForgeModule`, with services in `AddServices`). Add it to `Forge.slnx` and `ModuleRegistry.BuiltIn`.
2. Follow `docs/architecture/data-flow.md` (reference: `Forge.Modules.Operations`): `Endpoints/` → one use case per operation in `Application/` → store in `Infrastructure/` using `ISqlExecutor` with the BFF SQL verbatim. Port behavior from the TypeScript feature file and SQL (the source of truth), including messages, validation order and status codes. Use `.WithForgeAccess(...)` for access and `IUnitOfWork` + `IAuditWriter`/`IIdempotencyService` for writes; give responses real schemas in the contract.
3. Restate the module's Vitest behavior in xUnit; parity and contract tests must pass, and so must the browser suites through the .NET front door.
4. Move the web screens' calls into `modules/<m>/api/` (lowers the `check-data-flow` baseline). Enable `Forge:Migration:Modules:<Name>`. Unported operations keep going to the BFF via YARP (`Forge:LegacyBff:BaseUrl`).
5. Update `docs/migration/tracker.md`.

New features go in .NET once their module has flipped; until then, in the BFF.

## Warnings
- **Next.js 16 differs from training data.** Read `apps/web/node_modules/next/dist/docs/` before using Next APIs (`apps/web/AGENTS.md`). Builds use `--webpack`.
- `apps/web/src/generated/api-schema.d.ts` is **generated**; don't hand-edit it. Prefer generated types over new hand-written response interfaces.
- Never read or commit `.env`, `.env.local`, `apps/web/.env.local`, `apps/web/.dev.vars`, `infra/docker/.env`. No secret-like names in `NEXT_PUBLIC_*` (CI fails).
- **Parity vectors:** after changing BFF crypto/date/JSON code, regenerate from the repo root with `node --no-warnings --experimental-transform-types --conditions=react-server --import ./apps/api/tests/vectors/register.mjs apps/api/tests/vectors/generate-vectors.mjs`.
- **Old backend:** the ASP.NET backend removed in `f5c50ed` (`server/Forge.sln`) and its ledgers are only in git history (`git show e687849:docs/DECISIONS.md`). The open `D-*` policy defaults are listed in `docs/architecture/domains.md`.
- The service worker must never cache `/api/*` or authenticated HTML.
- Skip `apps/web/node_modules`, `tests/*/node_modules`, `.next*`, `.open-next`, `tests/*/reports`, `apps/api/**/bin|obj` when searching.

## Where to start investigating
1. `docs/architecture/ai-context.md` (retrieval recipes).
2. `apps/web/src/server/api/registry.ts` → the feature file (BFF), or `apps/api/src/Modules/` (.NET).
3. The screen in `apps/web/src/modules/<domain>/screens/`.
4. Tables in `infra/supabase/migrations`.
5. Tests in `apps/web/tests` and `apps/api/tests`.

For requirements, grep IDs (`FR-*`, `AC-*`, `D-*`) in `docs/product/spec.md`.
