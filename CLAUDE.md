# Forge — repository guide

## Purpose
Multi-branch gym business-management app: members, memberships/plans, billing ledger, check-ins, classes, trainers, leads, privacy/retention, reports, member portal, plus optional biometric devices and payment/messaging connectors.

## Architecture (one deployable)
- **Next.js 16 App Router** in `client/` serves the UI **and** a JSON BFF at `/api/v1` from one origin. No separate backend service.
- **Supabase**: PostgreSQL (private `forge` schema, raw SQL via `pg`, no ORM), Auth (password verification only), Cron (`forge.run_maintenance()` every 15 min), edge function `forge-csv-preview`.
- **Hosting**: Cloudflare Workers via OpenNext + Hyperdrive; or Node 24 behind Caddy/nginx/Cloudflare Tunnel (`deploy/`).
- **Demo mode** (`NEXT_PUBLIC_FORGE_MODE=demo`): same UI on an in-browser store (`client/src/demo`).
- Server layers (`client/src/server`): `api/` (dispatch, router, registry, context) → `features/` (one module per domain, each exports a `Route[]`) → `services/` (audit, idempotency) + `domain/` (roles, gym-day dates) → `platform/` (postgres, supabase, crypto, SSRF guard).

Details: `docs/ARCHITECTURE.md`, `docs/folder-map.md`, `docs/business-domains.md`, `docs/dependency-map.md`, `docs/technology-stack.md`, `docs/context-loading-guide.md`.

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
- E2E: `npm run test:e2e` (demo build) · `npm --prefix client run test:e2e:server` (needs live Supabase + server on 127.0.0.1:3005 + `FORGE_E2E_SETUP_TOKEN`)
- Regenerate API types after editing `docs/openapi.json`: `npm --prefix client run gen:api`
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
- `docs/DECISIONS.md`, `STATUS.md`, traceability matrix still describe the **removed ASP.NET Core backend** (`server/Forge.sln`) — historical only.
- Case-insensitive FS: `docs/architecture.md` == `docs/ARCHITECTURE.md`.
- The service worker must never cache `/api/*` or authenticated HTML.
- Skip `client/node_modules`, `.next*`, `.open-next`, `test-results` when searching (they are most of the 1.6 GB).

## Where to start investigating
1. `docs/context-loading-guide.md` (retrieval recipes) · 2. `server/api/registry.ts` → the feature file · 3. matching page under `client/src/app/(group)/` · 4. tables in `supabase/migrations` · 5. related tests in `client/src/__tests__/server`. For requirements, grep IDs (`FR-*`, `AC-*`, `D-*`) in `docs/FORGE_SPEC.md`.
