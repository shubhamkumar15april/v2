# Forge architecture

> Path note: on Windows/macOS (case-insensitive file systems) `docs/architecture.md` and `docs/architecture/overview.md` are the same file. Git tracks it as `ARCHITECTURE.md`.

## 1. System overview

Forge is a multi-branch gym business-management app (members, memberships, billing, classes, attendance, trainers, leads, privacy, integrations). It is a **single Next.js 16 application** that serves both the UI and a JSON **backend-for-frontend (BFF)** at `/api/v1` from one origin. PostgreSQL and authentication come from **Supabase**.

```text
Browser (React 19 UI, PWA service worker)
   │  same-origin fetch + cookies + X-CSRF-TOKEN
   ▼
Next.js App Router  ──────────────────────────────── apps/web/src/app
   ├─ pages (route groups: auth, operations, revenue, training, admin, portal, system)
   ├─ /api/health                      config readiness, no DB query (/api/v1/health does SELECT 1)
   └─ /api/v1/[...path]  → dispatch()  ───────────── apps/web/src/server/api
            │  rate limit → CSRF/origin → session auth → role check
            ▼
        Feature route handlers ───────────────────── apps/web/src/server/features/*
            │  raw SQL, transactions, idempotency, audit
            ▼
        platform/postgres (pg Pool | Hyperdrive) ──► Supabase PostgreSQL (`forge` schema)
        platform/supabase-auth ─────────────────────► Supabase Auth (GoTrue)
        imports.ts ── HMAC-signed fetch ────────────► Supabase Edge Function `forge-csv-preview`
        biometrics / integrations ── SSRF-guarded ──► TimeWatch iDMS, payment/SMS/WhatsApp/email providers
                                                     ▲
        pg_cron every 15 min: forge.run_maintenance() (membership lifecycle + ledger reconciliation)
```

### Deployment topologies

| Topology | Runtime | DB connection |
| --- | --- | --- |
| Cloud (primary) | Cloudflare Workers via OpenNext (`apps/web/wrangler.jsonc`, `scripts/cloudflare.mjs`) | Hyperdrive binding `HYPERDRIVE` (query cache **disabled**) as `forge_runtime` |
| Self-hosted / LAN | `next start` on Node 24 behind Caddy, nginx or Cloudflare Tunnel (`infra/proxy/`) | `FORGE_DATABASE_URL` (`forge_runtime`, TLS `verify-full`) |
| Demo | Browser-only, `NEXT_PUBLIC_FORGE_MODE=demo` | none — in-memory fixtures in `apps/web/src/demo` |

## 2. Component relationships (server layers)

Dependencies flow downward only: `app → apps/api/api → apps/api/features → apps/api/services | apps/api/domain → apps/api/platform`.

| Directory | Responsibility |
| --- | --- |
| `apps/web/src/app` | App Router pages by domain route group; `api/v1/[...path]/route.ts` delegates every verb to `dispatch()` |
| `apps/web/src/modules/<domain>` | UI by business domain: `screens/` (one per route; `page.tsx` files only re-export them), `components/`, `lib/`, `index.ts` public surface |
| `apps/web/src/shared` | Cross-domain UI: `ui/` primitives, `layout/` (`app-shell.tsx`), `auth/session-context.tsx` (`useSession`, `apiFetch`, CSRF), `api/` (openapi-fetch client), `customization/`, `theme/`, `pwa/`, `config/mode.ts`; generated API types in `src/generated/` |
| `apps/web/src/demo` | Demo-mode store and fixtures (no server writes) |
| `apps/web/src/server/api` | `dispatch.ts` (pipeline), `router.ts` (specificity matcher), `registry.ts` (all routes), `page-includes.ts` (`?include=` page reads, built from existing GET handlers), `workspaces.ts` (`GET /enroll/workspace` only), `rate-policy.ts` (request limits), `public-api.ts` (API key boundary), `context.ts` (Context, ETag/If-Match, cookies), `input.ts` (validation), `pagination.ts` (keyset), `problem.ts` (RFC 7807 errors) |
| `apps/web/src/server/features` | One file per domain exporting `xxxRoutes: Route[]`; owns its SQL, validation, transactions and audit events |
| `apps/web/src/server/features/identity` | Setup, login, session cookies, CSRF, throttling, password change, branch switch, Owner/Manager TOTP MFA |
| `apps/web/src/server/domain` | Roles/role groups (`access.ts`) and branch-local gym-day date math (`dates.ts`) |
| `apps/web/src/server/services` | Cross-cutting: `audit.ts`, `idempotency.ts` |
| `apps/web/src/server/platform` | `postgres.ts` (pool/Hyperdrive, nested SAVEPOINT transactions, COPY streams), `supabase-auth.ts`, `supabase-fetch.ts`, `crypto.ts`, `outbound-security.ts` (SSRF guard), `provider-crypto.ts`, `biometric-idms.ts`, `biometric-punches.ts` |
| `infra/supabase/migrations` | Schema, roles, grants, invariants, PL/pgSQL routines, cron job |
| `infra/supabase/functions/forge-csv-preview` | Deno edge function: streaming CSV validation into `import_previews` as `forge_importer` |

## 3. Request lifecycle (`apps/web/src/server/api/dispatch.ts`)

1. Reject method-override headers, bad/NUL path segments, unsafe path params (>128 chars or injection chars).
2. Match route by method + segment count, most literal segments wins (`router.ts`). Unknown → 404 problem.
3. In-memory rate limit per class (`rate-policy.ts`), a minute: sign-in 30 per address; reads 180, searches 120, writes 60, payments 30, exports 20 per session; plus a share per branch.
4. Origin/CSRF validation (skipped only for public `/webhooks/*`, which use HMAC signatures).
5. Non-public route without session cookie → 401 (no DB connection opened). Anonymous `GET /session` mints a CSRF token without DB.
6. `withDatabase()` checks out one connection; `authenticate()` binds Supabase claims → Forge session → user, role, active branch.
7. `mustChangePassword` blocks everything except session/logout/change-password. Role check against `route.access` (`"public" | "session" | Role[]`).
8. Handler runs; errors map to problem JSON (`23505`/`23P01` → 409, check/format violations → 422, else 500) with `X-Correlation-ID`. Responses are `private, no-store`.

## 4. Major data flows

- **Enrollment** (`POST /enrollments`, memberships.ts): new or existing member + plan version → membership + invoice in one transaction, idempotency key required, audit event.
- **Billing** (billing.ts): invoices → payments → allocations → refunds. Payments, allocations and refunds are **append-only** (UPDATE/DELETE revoked); concurrency serialized by advisory locks; currency must match. Corrections use void/refund/reallocate, never edits.
- **Check-in / attendance** (operations.ts): desk check-in validates access via `forge.member_access_status`; management can override.
- **Membership lifecycle** (DB): `forge.run_membership_lifecycle()` activates, freezes/resumes, cancels and expires memberships by branch-local gym day and appends `membership_events`.
- **Scheduled maintenance**: pg_cron `forge-maintenance` every 15 min → `forge.run_maintenance()` → lifecycle + per-branch `reconcile_ledgers` when dirty (checkpointed in `job_checkpoints`) → `reconciliation_incidents`.
- **Messages, door punches, refund checks and automatic renewals** (renewals once an hour): Cloudflare Cron Trigger every 5 min → `worker/scheduled.ts` (signed, in-Worker) → `/api/internal/jobs` → `scheduled-jobs.ts`: one query finds branches with work, then due messages under 24 h old are sent (inside the branch's own sending hours, if set) and yesterday's and today's punches fetched, per branch. `Forge.Worker` has the same jobs, off until it is deployed.
- **CSV member import**: `POST /imports/members/preview` streams ≤5 MiB to the edge function with an HMAC (`branch:actor:time`, 60 s window); function validates/normalizes phones and writes `import_previews` via `forge.create_import_preview`. Owner applies with `POST /imports/{id}/apply` → `forge.apply_import_preview`.
- **Biometrics (M5)**: Owner configures TimeWatch iDMS connector (AES-256-GCM-encrypted API key) → device sync, member↔device-user mappings, punch pull/ingest → `classifyBiometricPunch` → attendance or manual review queue; revoke/reinstate devices; branch reconciliation.
- **External connectors (M5)**: Pay now `POST /invoices/{id}/online-payment` (Razorpay payment links, recorded once per Razorpay payment id; see `payments-and-integrations.md`); payment webhooks `POST /webhooks/payments/{branchId}` (public, HMAC-SHA256 verified, replay-safe events → invoice reconciliation); reminder queue (`reminder_jobs`, opt-in `messaging_consents`, exponential backoff, dispatched via `POST /integrations/reminders/dispatch`). Accounts for the accountant are the `monthly_accounts` and `day_book` reports.
- **Privacy**: member export/anonymize, retention due list + confirm-delete (scrubs assessments, writes `privacy_action_tombstones`), legal holds, data-subject privacy exports by token, portal deletion requests. Tombstones are replayed after backup restore (`apps/web/scripts/backup.mjs`, `infra/supabase/recovery/replay-tombstones.sql`).
- **Page reads**: a page opens with one request. Twelve reads take `?include=` (for example `GET /members?include=trainers,overview`): existing handlers run in-process on one connection, each with its own role rule. Only the enrol page has a read of its own (`GET /enroll/workspace`). Details: [api-platform.md](api-platform.md).
- **Health data**: assessment measures and notes are stored AES-256-GCM encrypted (`frg_hd1`, `platform/health-crypto.ts`; format in `security.md` §6).
- **Client data access**: pages call `useSession().apiFetch` (adds CSRF, handles 401/password-change); in demo mode the same pages read `useDemoStore()`.

## 5. Key architectural decisions

1. **One origin, one deployable** — UI and BFF in the same Next.js app; no separate API service (the earlier ASP.NET Core backend was removed in commit `f5c50ed`).
2. **SQL-first, no ORM** — features write parameterized SQL through a tiny `Database` interface (`rows/one/transaction/copy`). Invariants live in PostgreSQL constraints, triggers and routines.
3. **Private schema + least-privilege roles** — `forge` schema is revoked from `anon`/`authenticated`; app uses `forge_runtime`, the edge function uses `forge_importer`, operator scripts use the admin URI. Supabase Data API is not used.
4. **Own session layer on top of Supabase Auth** — Supabase verifies passwords; Forge issues `forge_session` cookies bound to user + branch, enforces idle/absolute expiry, roles, Owner/Manager MFA, CSRF.
5. **Branch scoping everywhere** — every business row carries `branch_id`; queries filter by the session's active branch.
6. **Safe writes** — `Idempotency-Key` on money/enrollment writes (`services/idempotency.ts`), ETag/`If-Match` optimistic concurrency on mutable records, append-only ledgers, audit events in the same transaction.
7. **Contract-first API** — `packages/api-contract/openapi.json` is the contract; `src/generated/api-schema.d.ts` is generated; `apps/web/tests/integration/contract/api-contract.test.ts` checks registered routes against it, and the API tests of both backends compare every real answer with it.
8. **Branch-local time** — dates are `gym_day` strings; `pg` parsers keep `date`, `bigint`, `numeric` as strings (money is integer minor units).
9. **Security by default** — strict CSP/HSTS headers (`next.config.ts`), SSRF guard for all outbound connector calls, encrypted provider secrets, service worker never caches API or authenticated HTML.
10. **Demo mode** — same UI against an in-browser store for sales/demo and E2E regression without a backend.

## 6. Technology stack

### Languages

| Language | Where |
| --- | --- |
| TypeScript 5.9 (strict) | `apps/web/src` (UI + server BFF), edge function, tests |
| SQL / PL/pgSQL | `infra/supabase/migrations`, `infra/supabase/recovery` |
| JavaScript (ESM `.mjs`) | `apps/web/scripts` operator CLIs, `apps/web/public/sw.js` |
| CSS (Tailwind v4) | `apps/web/src/styles/globals.css` |

### Runtime and frameworks

| Item | Version / notes |
| --- | --- |
| Node.js | **24 LTS** (`.nvmrc`, `engines >=24 <25`) |
| Next.js | **16.4.6**, App Router, built with `--webpack` (not Turbopack). API route uses `runtime = "nodejs"`. Breaking changes vs older Next — see `apps/web/AGENTS.md` |
| React | 19.3.1 |
| Tailwind CSS | 4.3 via `@tailwindcss/postcss`; `class-variance-authority`, `clsx`, `tailwind-merge` |
| UI libs | Radix Dialog/Slot, `lucide-react` icons, local fonts (`@fontsource/inter`, `plus-jakarta-sans`) |
| Validation | Hand-written validators in `apps/web/src/server/api/input.ts` (no schema library; `zod` was removed as unused) |
| Phone numbers | `libphonenumber-js` (app and edge function) |

### Data and identity

| Item | Notes |
| --- | --- |
| Database | Supabase PostgreSQL (local config: major 17). Private `forge` schema. Extensions: `pg_trgm`, `btree_gist`, `pg_cron` |
| DB driver | `pg` 8 + `pg-copy-streams` (COPY exports). No ORM |
| Auth | Supabase Auth (`@supabase/supabase-js`, `@supabase/ssr`) for password verification; Forge-owned session cookies, CSRF and TOTP MFA |
| Scheduler | Supabase Cron (`pg_cron`) job `forge-maintenance`, every 15 min |
| Edge function | Deno, `forge-csv-preview` (`npm:csv-parse`, `npm:pg`, `npm:libphonenumber-js`) |
| Message queues | None. Reminder delivery uses a DB-backed queue table (`reminder_jobs`) |

### Infrastructure

| Item | Notes |
| --- | --- |
| Cloudflare Workers | Production host via `@opennextjs/cloudflare` + `wrangler` 4; assets binding; `nodejs_compat` |
| Cloudflare Hyperdrive | Worker → Supabase Postgres pooling (cache disabled) |
| Self-hosted option | Node `next start` behind Caddy 2 / nginx / Cloudflare Tunnel (`infra/proxy/`) |
| PWA | Hand-written service worker; never caches API or authenticated HTML |
| CI/CD | GitHub Actions: `ci.yml` (lint, typecheck, Vitest, npm audit, Cloudflare bundle, browser acceptance), `backend.yml` (.NET build/tests, Trivy image scan), `deploy.yml` (manual release + rollback); Actions pinned by commit SHA; Dependabot |

### Build, test, tooling

| Tool | Use |
| --- | --- |
| npm (root proxies to `apps/web/`) | `npm ci --prefix apps/web` to install |
| ESLint 9 + `eslint-config-next` | `npm run lint` |
| `tsc --noEmit` | `npm run typecheck` |
| Vitest 5 + jsdom + Testing Library | `npm test` (`apps/web/tests`) |
| Playwright 1.66 + `@axe-core/playwright` (separate package `tests/e2e`: page objects, fixtures, Excel test data) | `test:e2e` (demo), `test:e2e:server` (live Supabase, port 3005) |
| `openapi-typescript` / `openapi-fetch` | `gen:api` regenerates `src/generated/api-schema.d.ts` from `packages/api-contract/openapi.json` |
| Supabase CLI v3 | `supabase start`, `db push`, `functions deploy` |

### Major dependencies at a glance

`next`, `react`, `pg`, `@supabase/supabase-js`, `@supabase/ssr`, `openapi-fetch`, `libphonenumber-js`, `lucide-react`, `@radix-ui/*`, `tailwindcss`; dev: `@opennextjs/cloudflare`, `wrangler`, `vitest`, `@playwright/test`, `openapi-typescript`.

## 7. Dependencies

Forge is one deployable (Next.js app) plus database-resident logic and one edge function. "Services" below are runtime components, not microservices.

### Runtime component dependencies

```text
Browser UI ──► Next.js routes ──► modules/<domain> screens ──► shared/auth/session-context (apiFetch) ──► /api/v1 BFF
/api/v1 BFF ──► Supabase Postgres (forge_runtime)          [every request except early rejects and anonymous /session probes]
            ──► Supabase Auth (GoTrue)                     [login, setup, password ops, claim verification]
            ──► Edge fn forge-csv-preview (HMAC)           [CSV preview only]
            ──► TimeWatch iDMS HTTP API                    [biometrics, Owner-configured]
            ──► Payment / SMS / WhatsApp / email providers [reminders dispatch, outbound only]
Payment provider ──► /api/v1/webhooks/payments/{branchId}  [inbound, HMAC-SHA256]
Edge fn forge-csv-preview ──► Supabase Postgres (forge_importer)
pg_cron ──► forge.run_maintenance() (inside Postgres)
Operator scripts (apps/web/scripts) ──► Postgres admin URI, Supabase Auth admin, pg_dump/psql, wrangler
Cloudflare Worker ──► Hyperdrive ──► Supabase Postgres
```

### Internal module dependencies (`apps/web/src/server`)

| Module | Depends on |
| --- | --- |
| `api/dispatch` | `api/registry`, `api/router`, `api/context`, `features/identity/session` + `credentials`, `platform/postgres`, `platform/crypto` |
| `api/registry` | every `features/*` route array |
| `features/*` | `api/context` (Context, identify, etag/matchVersion), `api/input`, `api/problem`, `api/pagination`, `domain/access`, `domain/dates`, `services/audit`, `services/idempotency`, `platform/postgres` |
| `features/identity/*` | `platform/supabase-auth`, `platform/crypto`, `platform/postgres` |
| `features/imports` | `platform/supabase-fetch` (DNS-safe fetch to Supabase) |
| `features/biometrics` | `platform/biometric-idms`, `platform/biometric-punches`, `platform/outbound-security` |
| `features/integrations` | `platform/provider-crypto`, `platform/outbound-security` |
| `services/*` | `api/context`, `platform/postgres`, `platform/crypto` |

**Most referenced internals:** `api/context.ts`, `api/problem.ts`, `api/input.ts`, `domain/access.ts`, `platform/postgres.ts`, `services/audit.ts`, `services/idempotency.ts`.

### Shared libraries (client side)

| Module | Used by |
| --- | --- |
| `shared/auth/session-context.tsx` | ~42 pages/components (all server-mode data access) |
| `demo/demo-store.tsx` | ~46 pages/components (demo mode) |
| `shared/ui/*` | All pages |
| `shared/layout/app-shell.tsx`, `page-header.tsx` | All authenticated pages |
| `shared/customization/preferences.tsx` | Overview, section customizers, settings |
| `generated/api-schema.d.ts` | `shared/api/client.ts`, typed calls |

### Database-resident logic

| Routine | Called by |
| --- | --- |
| `forge.run_maintenance()` | pg_cron every 15 min; operator manually |
| `forge.run_membership_lifecycle()`, `forge.reconcile_member()`, `forge.append_membership_event()`, `forge.cancel_membership()` | maintenance + membership features |
| `forge.member_access_status()` | check-in |
| `forge.reconcile_ledgers()` | maintenance, reconciliation run endpoint |
| `forge.retention_candidates()` | privacy/retention |
| `forge.create_import_preview()` / `forge.apply_import_preview()` | edge function / imports apply |
| `forge.provisioned_auth_user()` | identity provisioning |

### External systems

| System | Purpose | Config |
| --- | --- | --- |
| Supabase Postgres | System of record | `FORGE_DATABASE_URL` / Hyperdrive; `FORGE_MIGRATION_DATABASE_URL` (operator) |
| Supabase Auth | Password verification, user provisioning | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` |
| Supabase Edge Functions | CSV preview | `FORGE_IMPORT_SECRET`, `FORGE_IMPORT_DATABASE_URL` |
| Supabase Cron | Maintenance scheduling | migration `…0700_schedule_jobs.sql` |
| Cloudflare Workers + Hyperdrive | Hosting | `FORGE_HYPERDRIVE_ID`, Worker secrets |
| TimeWatch iDMS | Biometric devices | stored encrypted per branch (`biometric_connectors`) |
| Payment/SMS/WhatsApp/email providers | Webhooks, reminders | stored encrypted (`provider_connectors`); disconnected by default |
| GitHub Actions | CI | `.github/workflows/ci-web.yml` |

Other secrets: `FORGE_APP_SECRET` (signing; also derives the health-data key `app`), `FORGE_HEALTH_KEY_ID`/`FORGE_HEALTH_KEYS`, `FORGE_MFA_KEY_ID`/`FORGE_MFA_KEYS`, `FORGE_BACKUP_KEY_ID`/`FORGE_BACKUP_KEYS`, `FORGE_TRUST_PROXY`, `FORGE_ALLOWED_ORIGINS`, `FORGE_DB_POOL_MAX`, `FORGE_DB_QUERY_TIMEOUT_MS`, `NEXT_PUBLIC_FORGE_MODE`.

See also [supabase-cloudflare.md](../runbooks/supabase-cloudflare.md) (setup/deploy), [https-proxies.md](../runbooks/https-proxies.md) (proxies), [operations.md](../runbooks/operations.md) (operations), [domains.md](domains.md).
