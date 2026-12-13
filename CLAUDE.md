# Forge — repository guide

## Purpose
Multi-branch gym business-management app: members, memberships/plans, billing ledger, check-ins, classes, trainers, leads, privacy/retention, reports, member portal, plus optional biometric devices and payment/messaging connectors.

## Reality check (read first)
- **Production is the Next.js BFF + Supabase.** The .NET backend in `server/` serves **1 of 163** operations (`/health`) and is not deployed. Redis is **not** used (deliberate). Don't describe the system as "migrated".
- Status and priorities: `docs/migration/MigrationTracker.md` and `docs/migration/Roadmap.md`; last full review: `docs/migration/reviews/2026-12-13-enterprise-review.md`. The browser-acceptance CI job was red from the Supabase migration until 2026-12-13 (CSRF rejected `127.0.0.1` under `next start`; fixed in `identity/session.ts`). Docs index with a per-file implemented/not-implemented review: `docs/README.md`.
- Before adding .NET foundation code, make sure a module needs it in the same change (about 40% of the foundation still has no caller). Frontend: prefer generated types from `src/lib/api/schema.d.ts` over new hand-written `Server*` response types (33 already exist and are debt).

## Architecture (one deployable)
- **Next.js 16 App Router** in `client/` serves the UI **and** a JSON BFF at `/api/v1` from one origin. No separate backend service.
- **Supabase**: PostgreSQL (private `forge` schema, raw SQL via `pg`, no ORM), Auth (password verification only), Cron (`forge.run_maintenance()` every 15 min), edge function `forge-csv-preview`.
- **Hosting**: Cloudflare Workers via OpenNext + Hyperdrive; or Node 24 behind Caddy/nginx/Cloudflare Tunnel (`deploy/`).
- **Demo mode** (`NEXT_PUBLIC_FORGE_MODE=demo`): same UI on an in-browser store (`client/src/demo`).
- Server layers (`client/src/server`): `api/` (dispatch, router, registry, context) → `features/` (one module per domain, each exports a `Route[]`) → `services/` (audit, idempotency) + `domain/` (roles, gym-day dates) → `platform/` (postgres, supabase, crypto, SSRF guard).

Details: `docs/ARCHITECTURE.md` (incl. technology stack and dependencies), `docs/README.md` (index + folder map), `docs/business-domains.md`, `docs/context-loading-guide.md`.

## Important services / entry points
- API entry: `client/src/app/api/v1/[...path]/route.ts` → `client/src/server/api/dispatch.ts`
- Route list: `client/src/server/api/registry.ts`; route + Context types: `server/api/context.ts`
- Auth/session/CSRF: `client/src/server/features/identity/session.ts`
- DB access: `client/src/server/platform/postgres.ts`
- Client data access: `client/src/lib/auth/session-context.tsx` (`useSession().apiFetch`)
- App shell/nav: `client/src/components/layout/app-shell.tsx`
- Schema: `supabase/migrations/20261207000100_forge_schema.sql` (+ later migrations)

## Commands (run from repo root; Node 24, Windows host — use `npm.cmd` in PowerShell if `npm` scripts are blocked)
- Install: `npm ci --prefix client`
- Dev: `npm run dev` (port 3000) · Demo: `npm run start:demo`
- Full check: `npm run verify` (lint → typecheck → vitest → build)
- Individually: `npm run lint`, `npm run typecheck`, `npm test`
- E2E: `npm run test:e2e` (demo build; set `FORGE_DEMO_PORT` if port 3000 is busy, Playwright reuses whatever listens there) · `npm --prefix client run test:e2e:server` (needs live Supabase + server on 127.0.0.1:3005 + `FORGE_E2E_SETUP_TOKEN`; includes the cross-branch isolation spec)
- Regenerate API types after editing `docs/openapi.json`: `npm --prefix client run gen:api`
- Releases: `.github/workflows/deploy.yml` (manual; verify → migrations dry run → deploy → smoke test → automatic rollback). Never run production migrations from a dev machine without the dry run.
- Cloudflare: `npm run cf:build`, `npm run cf:verify`, `npm run cf:deploy`
- DB: `supabase db push --remote --dry-run` then `supabase db push --remote`; local `supabase start`

## Database
- Supabase Postgres, schema `forge`, revoked from `anon`/`authenticated`. App role `forge_runtime`; edge function role `forge_importer`; migrations/setup use the admin URI.
- Extensions: `pg_trgm`, `btree_gist`, `pg_cron`. Business logic also lives in PL/pgSQL (`forge.run_membership_lifecycle`, `reconcile_ledgers`, `member_access_status`, import routines).
- Every business table has `branch_id`; queries must filter by the session's branch.
- `pg` parsers return `date`, `bigint`, `numeric` as **strings**; money is integer minor units.
- Migrations are timestamped `YYYYMMDDHHMMSS_name.sql`; add new files, never edit applied ones.

## Conventions / coding standards
- New endpoint: add a `Route` (`method`, `path` with `{param}`, `access` = `"public" | "session" | role group`) to the feature's routes array, update `docs/openapi.json`, run `gen:api`; `__tests__/server/api-contract.test.ts` enforces the match.
- Use role groups from `server/domain/access.ts` (`owners`, `management`, `desk`, `staff`). Throw `Problem`/helpers from `server/api/problem.ts`; never leak SQL or secrets in errors/logs.
- Validate input with `server/api/input.ts`; parameterized SQL only (`$1…`); identifiers via `sqlName()`.
- Multi-step writes: one `db.transaction`, write `audit()` in the same transaction. Money/enrollment writes use `idempotent()` (`Idempotency-Key`). Mutable records use ETag + `If-Match` (`etag`/`matchVersion`).
- Ledger tables are append-only (UPDATE/DELETE revoked): correct with void/refund/reallocation rows. Serialize with `pg_advisory_xact_lock` where row locks are unavailable.
- Outbound HTTP to user-configured hosts must go through `platform/outbound-security.ts`; connector secrets are encrypted (`provider-crypto.ts`).
- UI: Tailwind v4 tokens in `styles/globals.css`, primitives in `components/ui`. Server-mode pages fetch via `apiFetch`; keep demo-store parity for user-facing features.
- TypeScript strict, ESM, `@/` alias → `client/src`. `.editorconfig` governs whitespace.

## Warnings
- **Next.js 16 differs from training data** — read `client/node_modules/next/dist/docs/` before using Next APIs (`client/AGENTS.md`). Builds use `--webpack`.
- `client/src/lib/api/schema.d.ts` is **generated** — don't hand edit.
- Never read or commit `.env`, `.env.local`, `client/.env.local`, `client/.dev.vars`. No secret-like names in `NEXT_PUBLIC_*` (CI fails).
- The old ASP.NET Core backend (`server/Forge.sln`, removed in `f5c50ed`) and its ledgers (`DECISIONS.md`, `STATUS.md`, `ACCEPTANCE.md`, traceability matrix, implementation plan) are gone; read them from git history (`git show e687849:docs/DECISIONS.md`) only if you need old context. The new backend is `server/Forge.slnx` (see Migration program). Open `D-*` policy defaults are listed in `docs/business-domains.md`.
- Case-insensitive FS: `docs/architecture.md` == `docs/ARCHITECTURE.md`.
- The service worker must never cache `/api/*` or authenticated HTML.
- Skip `client/node_modules`, `.next*`, `.open-next`, `test-results` when searching (they are most of the 1.6 GB).

## Migration program (.NET 10 + PostgreSQL 17 + Hangfire + Docker): foundation done, modules in progress
- **Status: `docs/migration/MigrationTracker.md`** (update it with every module change). Blueprint index: `docs/migration/README.md`.
- Backend: `server/Forge.slnx` — `src/Forge.SharedKernel`, `Forge.Domain`, `Forge.Application`, `Forge.Infrastructure`, `Forge.Api` (modules in `Modules/<Name>/`, one per `client/src/server/features/*` file), `Forge.Worker` (Hangfire), `Forge.Tools` (`db migrate|adopt|status|roles`); tests in `server/tests`.
- Commands (from `server/`): `dotnet tool restore` (pinned dotnet-ef) · `dotnet build Forge.slnx` · `dotnet test --solution Forge.slnx` (PostgreSQL 17 suites need Docker) · `dotnet format Forge.slnx --verify-no-changes` · new migration: `dotnet tool run dotnet-ef migrations add <Name> -p src/Forge.Infrastructure -s src/Forge.Tools -o Persistence/Migrations` (new tables need an explicit `GRANT ... TO forge_runtime` in the migration) · for `dotnet ef`, `-c` means `--context`; use `--configuration`.
- Architecture decisions to respect: [Security.md](docs/migration/Security.md) (Argon2id via `IPasswordHasher`, no CORS headers ever, branch scoping on every `{id}` lookup), [Api.md](docs/migration/Api.md) (an operation with no UI caller is usually a **UI gap, not dead code**: never delete one without checking it), [DataAndJobs.md](docs/migration/DataAndJobs.md) (no queries inside loops over request/device lists; every new index needs a query that uses it, shown with `EXPLAIN ANALYZE`), [CostAndPerformance.md](docs/migration/CostAndPerformance.md) (no Redis until more than one API instance).
- During coexistence, **all DDL goes through `supabase/migrations`** (production applies it with `supabase db push`); the .NET baseline embeds those files automatically. EF migrations are only for tables the .NET backend owns.
- Parity vectors: after changing BFF crypto/date/JSON code, regenerate from the repo root with `node --no-warnings --experimental-transform-types --conditions=react-server --import ./server/tests/vectors/register.mjs server/tests/vectors/generate-vectors.mjs` (it executes the real TypeScript).
- Porting a module: add `Modules/<Name>/<Name>Module.cs` implementing `IForgeModule`, register it in `ModuleRegistry.BuiltIn`, declare access with `.WithForgeAccess(ForgeAccess.Desk)` etc., read bodies with `JsonBody.ReadAsync` + `Input.*` (exact BFF messages), write through `ForgeUnitOfWork` + `IAuditWriter`/`IIdempotencyService`, then enable `Forge:Migration:Modules:<Name>`. Unported operations keep going to the Next BFF via YARP (`Forge:LegacyBff:BaseUrl`).
- Docker: `deploy/docker/Dockerfile.dotnet` (targets `api`, `worker`, `tools`), `deploy/docker/Dockerfile.web`, `deploy/compose/compose.yaml` (+ `.env.example`), `deploy/nginx/forge-docker.conf`.
- Strategy: strangler fig. A new `server/` .NET solution sits in front of `/api/v1` and uses YARP to fall back to the Next BFF for unported operations. Modules flip one at a time behind flags on the **same database**. Identity is ported last, then Supabase is removed, then `client/src/server` is deleted.
- Rules while porting:
  - The **current TypeScript + SQL are the behavioral source of truth**. The pre-`f5c50ed` .NET code (`git show 2a41243:server/...`) is reference only.
  - Preserve `docs/openapi.json` exactly, including JSON value types (some int8/numeric/date fields are strings) and problem `type` codes.
  - Keep crypto formats byte-exact: CSRF/cursor HMAC with `FORGE_APP_SECRET`, `frg_bio1/2`, the MFA envelope, `frg_hd1` health data (`docs/migration/Security.md` §6), `FRGBKP01`.
  - Keep PL/pgSQL routines and DB grants. Append-only tables are insert-only in EF.
  - Do not use AutoMapper or MediatR (licensing). Pin FluentAssertions 7.x unless a v8 license exists.
  - Do not change frontend pages. The frontend stays same-origin, with the same cookies and CSRF.
  - The BFF **ignores unknown JSON properties** and validates field-by-field; never switch modules to strict typed binding.
  - `server/` uses SHA-256 Git objects workaround (SourceLink off) and FluentAssertions 7.2.2; .NET 11 packages exist but stay on the 10.0.x line.
- Until the migration lands, new features go in the TypeScript BFF unless their module has already flipped to .NET.

## Where to start investigating
1. `docs/context-loading-guide.md` (retrieval recipes) · 2. `server/api/registry.ts` → the feature file · 3. matching page under `client/src/app/(group)/` · 4. tables in `supabase/migrations` · 5. related tests in `client/src/__tests__/server`. For requirements, grep IDs (`FR-*`, `AC-*`, `D-*`) in `docs/FORGE_SPEC.md`.
