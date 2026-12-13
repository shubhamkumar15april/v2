# Forge — repository guide

## Purpose
Multi-branch gym business-management app: members, memberships/plans, billing ledger, check-ins, classes, trainers, leads, privacy/retention, reports, member portal, plus optional biometric devices and payment/messaging connectors.

## Reality check (read first)
- **Production today is Next.js (UI + `/api/v1` BFF) on Supabase**, hosted on Cloudflare Workers. The C# backend (`apps/api`) serves **1 of 163** operations (`/health`) and is not deployed. Don't describe the system as "migrated".
- **Target (approved, ADRs 0001–0008 in `docs/adr/`):**
  - C# / ASP.NET Core 10 API;
  - self-hosted PostgreSQL 17;
  - **no PL/pgSQL**: logic moves to C#;
  - Hangfire;
  - Next.js frontend only (static or SSR, decided later) on Cloudflare, with `/api/*` sent through a Worker and Cloudflare Tunnel to the API host;
  - Bunny Stream for exercise videos and on-demand classes;
  - Grafana Cloud for observability.
  The move is **module by module** behind flags.
- **Status:** `docs/migration/MigrationTracker.md`. **Priorities:** `docs/migration/Roadmap.md`. **Docs index and folder map:** `docs/README.md`.
- No Redis (deliberate, until more than one API instance).

## Repository layout
- `apps/web/`: Next.js 16 App Router.
  - `src/app/` is routes only: each `page.tsx` re-exports a screen.
  - `src/modules/<domain>/` holds `screens/`, `components/`, `lib/` and an `index.ts` (public surface).
  - `src/shared/` (ui, layout, api client, auth/session, config, customization, lib, pwa, theme); `src/generated/` (API types); `src/demo/` (demo store).
  - `src/server/` is the **legacy BFF**, deleted once the .NET port completes.
- `apps/api/`: `Forge.slnx`.
  - `src/Host/` (`Forge.Api`, `Forge.Worker`, `Forge.Tools`).
  - `src/BuildingBlocks/` (`SharedKernel`, `Domain`, `Application`, `Modularity` = module contract, `Infrastructure`).
  - `src/Modules/Forge.Modules.<Name>/` (one project per domain).
  - `tests/`.
- `packages/api-contract/openapi.json`: the single HTTP contract.
- `infra/`: `docker/` (Dockerfiles, compose), `proxy/` (nginx, caddy, cloudflared), `supabase/` (migrations, edge function, recovery; coexistence only).
- `docs/`: `architecture/`, `adr/`, `runbooks/`, `product/spec.md`, `migration/`.

**Boundaries (enforced; don't work around them):**
- **Web (ESLint):** `app/` and modules import another module only via `@/modules/<name>`, never deep paths. UI code never imports `@/server`. `shared/`, `demo/` and `generated/` never import modules or routes.
- **API (`tests/Forge.Architecture.Tests`):** building blocks never reference modules or hosts. Modules never reference hosts or each other. Module `Domain` code has no EF/HTTP/Hangfire. The host contains no feature endpoints.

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
  - Check: `npm run verify` (lint → typecheck → Vitest → build); also `npm run lint`, `npm run typecheck`, `npm test`.
  - E2E: `npm run test:e2e` (demo; set `FORGE_DEMO_PORT` if port 3000 is busy, because Playwright reuses whatever listens there). `npm --prefix apps/web run test:e2e:server` needs local Supabase (`npx supabase --workdir infra start`), a server on 127.0.0.1:3005 and `FORGE_E2E_SETUP_TOKEN`.
  - API types after a contract change: `npm --prefix apps/web run gen:api`.
- **API** (from `apps/api/`):
  - `dotnet tool restore` · `dotnet build Forge.slnx` · `dotnet test --solution Forge.slnx` (PostgreSQL 17 suites need Docker) · `dotnet format Forge.slnx --verify-no-changes`.
  - New EF migration: `dotnet tool run dotnet-ef migrations add <Name> -p src/BuildingBlocks/Forge.Infrastructure -s src/Host/Forge.Tools -o Persistence/Migrations`. For `dotnet ef`, `-c` means `--context`; use `--configuration`.
- **Docker:** `docker build -f infra/docker/Dockerfile.dotnet --target api|worker|tools .`; web image `infra/docker/Dockerfile.web`; stack `infra/docker/compose.yaml`.
- **Releases:** `.github/workflows/deploy-web.yml` (manual: verify → migrations dry run → deploy → smoke → automatic rollback). Never run production migrations without the dry run.
- **DB (coexistence):** `npx supabase --workdir infra db push --remote --dry-run`, then without `--dry-run`.

## Database
- Schema `forge`, revoked from `anon`/`authenticated`. App role `forge_runtime`; importer `forge_importer`; worker `forge_jobs`. Migrations and setup use the admin URI.
- **During coexistence all DDL goes through `infra/supabase/migrations`** (production applies them with `supabase db push`). The .NET baseline embeds those files. EF migrations are only for tables .NET owns. Never edit an applied migration; add a new timestamped file.
- Every business table has `branch_id`; every query filters by the session's branch.
- `pg` returns `date`, `bigint`, `numeric` as **strings**. Money is integer minor units.
- **PL/pgSQL is being removed (ADR 0004).** Port each function to a C# service in its owning module, with a fixture parity test against the SQL function, and drop the functions in the final migration. Keep declarative constraints, unique indexes and append-only `REVOKE`s.

## Conventions
- **Contract:** change `packages/api-contract/openapi.json` with the code. `ContractDiffTests` (.NET) and `api-contract.test.ts` (BFF) enforce it. Preserve JSON value types and problem `type` codes exactly.
- **Access:** role groups `owners`, `management`, `desk`, `staff` (`ForgeAccess` in .NET, `server/domain/access.ts` in the BFF). Every `{id}` lookup is branch-scoped. `apps/web/e2e/m4-branch-isolation.spec.ts` checks cross-branch access.
- **Input:** read bodies with `JsonBody.ReadAsync` + `Input.*` (.NET) or `server/api/input.ts` (BFF), with the exact current messages. Unknown JSON properties are **ignored**; never use strict typed binding.
- **Writes:**
  - One transaction, with the audit row inside it.
  - Money and enrollment writes use `Idempotency-Key`.
  - Mutable records use ETag + `If-Match`.
  - Ledgers are append-only: correct with void/refund/reallocation rows.
  - Use advisory locks where row locks are unavailable.
- **Security:** no CORS headers ever (one origin). Argon2id via `IPasswordHasher`. Outbound HTTP to user-configured hosts goes through the SSRF guard. Secrets are encrypted at rest. Keep crypto formats byte-exact: CSRF/cursor HMAC with `FORGE_APP_SECRET`, `frg_bio1/2`, the MFA envelope, `frg_hd1` health data (`docs/migration/Security.md` §6), `FRGBKP01`.
- **Performance:** no queries inside loops over request/device lists. Every new index needs a query shown to use it (`EXPLAIN ANALYZE`).
- **Licensing:** no AutoMapper or MediatR. FluentAssertions stays on 7.x. Stay on .NET 10.0.x packages.
- **UI:**
  - Tailwind v4 tokens in `apps/web/src/styles/globals.css`; primitives in `src/shared/ui`.
  - Screens fetch through `apiFetch`, with no server-only Next APIs (keeps static export possible).
  - Keep demo-store parity for user-facing features.
- **TypeScript** strict, ESM, `@/` → `apps/web/src`. **C#** warnings are errors, analyzers on. `.editorconfig` governs whitespace.

## Porting a BFF module to .NET
1. Create `src/Modules/Forge.Modules.<Name>/` (Domain/, Application/, Infrastructure/, Endpoints/, `<Name>Module.cs` implementing `IForgeModule`, with services in `AddServices`). Add it to `Forge.slnx` and `ModuleRegistry.BuiltIn`.
2. Port behavior from the TypeScript feature file and SQL (the source of truth), including messages and status codes. Use `.WithForgeAccess(...)` for access and `ForgeUnitOfWork` + `IAuditWriter`/`IIdempotencyService` for writes.
3. Restate the module's Vitest behavior in xUnit; parity and contract tests must pass, and so must the browser suites through the .NET front door.
4. Enable `Forge:Migration:Modules:<Name>`. Unported operations keep going to the BFF via YARP (`Forge:LegacyBff:BaseUrl`).
5. Update `MigrationTracker.md`.

New features go in .NET once their module has flipped; until then, in the BFF.

## Warnings
- **Next.js 16 differs from training data.** Read `apps/web/node_modules/next/dist/docs/` before using Next APIs (`apps/web/AGENTS.md`). Builds use `--webpack`.
- `apps/web/src/generated/api-schema.d.ts` is **generated**; don't hand-edit it. Prefer generated types over new hand-written response interfaces.
- Never read or commit `.env`, `.env.local`, `apps/web/.env.local`, `apps/web/.dev.vars`, `infra/docker/.env`. No secret-like names in `NEXT_PUBLIC_*` (CI fails).
- **Parity vectors:** after changing BFF crypto/date/JSON code, regenerate from the repo root with `node --no-warnings --experimental-transform-types --conditions=react-server --import ./apps/api/tests/vectors/register.mjs apps/api/tests/vectors/generate-vectors.mjs`.
- **Old backend:** the ASP.NET backend removed in `f5c50ed` (`server/Forge.sln`) and its ledgers are only in git history (`git show e687849:docs/DECISIONS.md`). The open `D-*` policy defaults are listed in `docs/architecture/domains.md`.
- The service worker must never cache `/api/*` or authenticated HTML.
- Skip `apps/web/node_modules`, `.next*`, `.open-next`, `test-results`, `apps/api/**/bin|obj` when searching.

## Where to start investigating
1. `docs/architecture/ai-context.md` (retrieval recipes).
2. `apps/web/src/server/api/registry.ts` → the feature file (BFF), or `apps/api/src/Modules/` (.NET).
3. The screen in `apps/web/src/modules/<domain>/screens/`.
4. Tables in `infra/supabase/migrations`.
5. Tests in `apps/web/src/__tests__` and `apps/api/tests`.

For requirements, grep IDs (`FR-*`, `AC-*`, `D-*`) in `docs/product/spec.md`.
