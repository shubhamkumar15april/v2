# Forge — repository guide

Multi-branch gym business-management app: members, memberships/plans, billing ledger, check-ins, classes, trainers, leads, privacy/retention, reports, member portal; optional biometric devices and payment/messaging connectors.

Detail lives in the linked files; open one only when the task needs it. Finding code cheaply: `docs/architecture/ai-context.md`. Docs index and folder map: `docs/README.md`. Don't read `docs/archive/` or dated reviews unless asked about history.

## Reality check (read first)
- **Production is Next.js (UI + `/api/v1` BFF) on Supabase**, on Cloudflare Workers. The C# backend (`apps/api`) is **not deployed**: with default flags it serves 1 of 166 contract operations (`/health`); the rest are behind module flags that are off (counts: `apps/api/README.md`). Don't call the system "migrated".
- 158 operations, `/health` included, are in both backends and **both stay** (owner's decision, 2026-12-25): change them together. `ContractDiffTests` fails if .NET misses one. Media (8, Bunny Stream) exists only in .NET (`x-forge-backend: dotnet`; the BFF answers 404).
- **Target (approved, ADRs 0001–0009 in `docs/adr/`), module by module behind flags:** ASP.NET Core 10, self-hosted PostgreSQL 17, **no PL/pgSQL**, Hangfire, frontend-only Next.js on Cloudflare (`/api/*` through a Worker and Tunnel), Bunny Stream, Grafana Cloud, and a Python analytics service that reads only daily rollup tables on a request, never the ledgers.
- Status: `docs/migration/tracker.md`. Priorities: `docs/migration/roadmap.md`. No Redis (deliberate, until more than one API instance).

## Layout (each app and test suite has a README with its folder map)
- `apps/web/`: Next.js 16 App Router. `src/app/` = routes only (each `page.tsx` re-exports a screen); `src/modules/<domain>/` = `api/`, `screens/`, `components/`, `lib/`, `index.ts` (public surface); `src/shared/`; `src/demo/`; `src/generated/`; `src/server/` = **legacy BFF**, deleted once the .NET port completes; `tests/` = Vitest `unit/`, `integration/`, `database/`.
  - Server and demo variants: dispatcher `screens/<x>-screen.tsx` plus `screens/<x>/{server-view,demo-view,shared}.tsx`. Keep files under ~800 lines (split along those seams, or move pure data into a `*-model.ts`).
- `apps/api/`: `src/Host/`, `src/BuildingBlocks/`, `src/Modules/Forge.Modules.<Name>/`, `tests/`. `apps/analytics/`: Python 3.13 reporting service.
- `packages/api-contract/openapi.json`: the single HTTP contract.
- `tests/{e2e,security,performance}/`: Playwright, black-box security + ZAP, k6; each its own package.
- `infra/`: `docker/`, `proxy/`, `observability/`, `supabase/` (migrations, `pending/`, edge function, recovery).

**Boundaries (enforced; don't work around them):**
- **Web (ESLint):** `app/` and modules import another module only via `@/modules/<name>`, never deep paths. UI code never imports `@/server`. `shared/`, `demo/` and `generated/` never import modules or routes.
- **API (`Forge.UnitTests/Architecture`):** building blocks never reference modules or hosts. Modules never reference hosts or each other. Module `Domain` code has no EF/HTTP/Hangfire. The host contains no feature endpoints.

## Entry points
- **BFF:** `apps/web/src/app/api/v1/[...path]/route.ts` → `src/server/api/dispatch.ts`. Same folder: `registry.ts` (routes; + `workspaces.ts`), `page-includes.ts` (`?include=`), `rate-policy.ts`, `public-api.ts`, `context.ts` (types). Session/CSRF: `src/server/features/identity/session.ts`. DB: `src/server/platform/postgres.ts`.
- **.NET:** `apps/api/src/Host/Forge.Api/Pipeline`, `Modules/ModuleRegistry.cs`; module contract `src/BuildingBlocks/Forge.Modularity`.
- **UI:** `apps/web/src/shared/auth/session-context.tsx` (`useSession().apiFetch`), `src/shared/layout/app-shell.tsx`.
- **Schema:** `infra/supabase/migrations/20261207000100_forge_schema.sql` + later migrations.
- Requirements: grep IDs (`FR-*`, `AC-*`, `D-*`) in `docs/product/spec.md`.

## Commands (repo root; Node 24; Windows host: use `npm.cmd` in PowerShell if scripts are blocked)
- **Web:** `npm ci --prefix apps/web` · `npm run dev` (port 3000) · `npm run start:demo` · `npm run verify` (all checks + build), or `lint`, `format`, `format:check`, `typecheck`, `test`, `test:unit`, `test:integration`, `test:database` (needs `FORGE_TEST_DATABASE_URL`). After a contract change: `npm --prefix apps/web run gen:api`. Server and static builds: `apps/web/README.md`.
- **API** (from `apps/api/`): `dotnet build Forge.slnx` · `dotnet test --project tests/Unit/Forge.UnitTests` · `dotnet test --solution Forge.slnx` (needs Docker) · `dotnet format Forge.slnx --verify-no-changes`. EF migrations and images: `apps/api/README.md`.
- **Analytics:** no Python on the host; run in the uv image (`apps/analytics/README.md`).
- **E2E:** `npm run test:e2e` (demo), `test:e2e:server`, `e2e:verify`. Specs use page objects and fixtures from `@fixtures`, never raw `@playwright/test` or selectors; data comes from the workbook. **Security:** `npm run test:security`, `security:zap`, `security:deps`. **Performance:** `npm run perf:smoke|load|stress|spike|soak|mixed` (`mixed` writes: local or disposable database only). Setup: each suite's README. Never point security or performance tests at production.
- **Releases:** `.github/workflows/deploy-web.yml` (manual). **DB:** `npx supabase --workdir infra db push --remote --dry-run`, then without `--dry-run`. Never run production migrations without the dry run.

## Database
- Schema `forge`, revoked from `anon`/`authenticated`. Roles: app `forge_runtime`, importer `forge_importer`, worker `forge_jobs`, analytics `forge_analytics` (reads rollups only) and `forge_rollup` (column grants on the sources). Migrations and setup use the admin URI.
- **Poolers:** the app may use the transaction pooler (`:6543`), so never set session state: `SET LOCAL` inside a transaction (`copy-stream.ts`, `ForgeUnitOfWork`). Migrations, setup and Hangfire need `:5432`.
- **All DDL goes through `infra/supabase/migrations`** during coexistence; the .NET baseline embeds those files. EF migrations are only for tables .NET owns. Never edit an applied migration; add a new timestamped file.
- Every business table has `branch_id`; every query filters by the session's branch. One exception: `GET /branches/overview` (owner; counts and sums only).
- `pg` returns `date`, `bigint`, `numeric` as **strings**. Money is integer minor units.
- **No new database functions (ADR 0004).** The 12 existing ones have C# ports with parity tests (`Forge.IntegrationTests/Plpgsql`), but the BFF and pg_cron still call the SQL: change both together. The drop waits in `infra/supabase/pending/` (README). Keep declarative constraints, unique indexes and append-only `REVOKE`s.

## Conventions
- **One read per page:** a page opens with one request; anything else it shows goes in its main read's `?include=` list (`page-includes.ts`, `PageIncludes`, `useScreenRead`), not a new operation or second request. Payment pages may use more. Hidden tabs ask for nothing. (`docs/architecture/api-platform.md`)
- **Internal by default:** every operation carries `x-forge-exposure` and `x-forge-rate-limit`, matched by both backends. Don't make one public (`publicApi`, `.WithPublicApi`) without the owner's decision. (`docs/architecture/public-api.md`)
- **Contract:** change `openapi.json` with the code. Before adding an operation, check that a field on an existing read or `PATCH` would not do (`docs/architecture/api-review.md` §2). Tests compare every real answer with it (`ResponseContract.cs`, `apps/web/tests/support/response-contract.ts`; keep the two alike). A field sometimes left out must not be `required`. Preserve JSON value types and problem `type` codes exactly.
- **Branch on every load:** `apiFetch` sends `X-Forge-Branch`; both backends refuse a stale one (`409 branch-changed`). Send it too if you must call `fetch` yourself. Currency and time zone come with the session (`useBranchProfile`); check its `details` before treating the address or UPI ID as not set.
- **Closed branches** keep records and refuse new business (`409 branch-closed`). A new operation that starts business goes into `server/api/closed-branch.ts` and `ClosedBranchGuard`, with `x-forge-closed-branch: refused` in the contract.
- **Access:** role groups `owners`, `management`, `desk`, `staff`, `payers` (desk, and a member for their own invoices) in `server/domain/access.ts` and `ForgeAccess`. Every `{id}` lookup is branch-scoped. Add every new operation with a path parameter to `packages/api-contract/branch-isolation.json`.
- **Input:** `server/api/input.ts` (BFF) or `JsonBody.ReadAsync` + `Input.*` (.NET), with the exact current messages. Unknown JSON properties are **ignored**; never use strict typed binding. Phones go through `normalizePhone()` / `PhoneInput.Normalize` (parity-tested); .NET timestamps come from the injected `IClock` (millisecond precision, like JavaScript `Date`; keyset cursors depend on it).
- **Writes:**
  - One transaction, with the audit row inside it.
  - Money and enrollment writes use `Idempotency-Key`; mutable records use ETag + `If-Match`.
  - Sensitive writes (accounts, roles, resets, refunds, connectors, the branch's UPI payee) re-check the caller's own password: `verifyStepUp`, `IOwnerStepUp`. Wrong answers count toward the account lock.
  - Ledgers are append-only: correct with void/refund/reallocation rows. Use advisory locks where row locks are unavailable.
- **Security:** no CORS headers ever (one origin). Argon2id via `IPasswordHasher`. Outbound HTTP to user-configured hosts goes through the SSRF guard. Secrets are encrypted at rest. Security headers live only in `apps/web/security-headers.ts`. Keep crypto formats byte-exact: CSRF/cursor HMAC with `FORGE_APP_SECRET`, `frg_bio1/2`, the MFA envelope, `frg_hd1`, `FRGBKP01` (`docs/architecture/security.md` §6).
- **Performance:** no queries inside loops over request/device lists. `apiFetch` caches reads in memory for 10 s; every write clears it, `{ fresh: true }` skips it. Every new index needs a query shown to use it (`EXPLAIN ANALYZE`).
- **Licensing:** no AutoMapper or MediatR. FluentAssertions stays on 7.x. Stay on .NET 10.0.x packages.
- **UI:**
  - Tailwind v4 tokens in `src/styles/globals.css`; primitives in `src/shared/ui`. No server-only Next APIs in screens (keeps static export possible); detail pages use `?id=` routes (`/members/view?id=…`).
  - Open a page with `useScreenRead`; later reads (tabs, dialogs, more rows) use `useApiRead`/`useApiPages` (`null` key until needed) inside `ReadSection`. Never show "none" or zero before the answer is in. List any file imported only for its load effect in `sideEffects` (`apps/web/package.json`). (`docs/architecture/loading-strategy.md`)
  - Pages that show a saved record open read only; changing it needs Edit mode (`useEditMode`, `EditModeSwitch`). Everyday work and creating records never do. `PageHeader` adds the way back itself; a status badge goes in `status`, not among the actions. (`docs/architecture/navigation.md`)
  - Keep demo-store parity for user-facing features.
- **TypeScript** strict, ESM, `@/` → `apps/web/src`. **C#** warnings are errors, analyzers on. `.editorconfig` governs whitespace.
- **New features** go in .NET once their module has flipped; until then, in the BFF. Porting steps: `apps/api/README.md`.

## Warnings
- **Next.js 16 differs from training data.** Read `apps/web/node_modules/next/dist/docs/` before using Next APIs (`apps/web/AGENTS.md`). Builds use `--webpack`.
- `apps/web/src/generated/api-schema.d.ts` is **generated**; don't hand-edit it. Prefer generated types over new hand-written response interfaces.
- Never read or commit `.env`, `.env.local`, `apps/web/.env.local`, `apps/web/.dev.vars`, `infra/docker/.env`. No secret-like names in `NEXT_PUBLIC_*` (CI fails).
- After changing BFF crypto/date/JSON code, regenerate the parity vectors (command: `apps/api/README.md`).
- The service worker must never cache `/api/*` or authenticated HTML.
- Skip `node_modules`, `.next*`, `.open-next`, `tests/*/reports`, `apps/api/**/bin|obj` when searching. Generated folders and how to recreate them: `docs/architecture/project-size.md`.
