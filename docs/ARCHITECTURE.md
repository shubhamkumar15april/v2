# Forge architecture

> Path note: on Windows/macOS (case-insensitive file systems) `docs/architecture.md` and `docs/ARCHITECTURE.md` are the same file. Git tracks it as `ARCHITECTURE.md`.

## 1. System overview

Forge is a multi-branch gym business-management app (members, memberships, billing, classes, attendance, trainers, leads, privacy, integrations). It is a **single Next.js 16 application** that serves both the UI and a JSON **backend-for-frontend (BFF)** at `/api/v1` from one origin. PostgreSQL and authentication come from **Supabase**.

```text
Browser (React 19 UI, PWA service worker)
   │  same-origin fetch + cookies + X-CSRF-TOKEN
   ▼
Next.js App Router  ──────────────────────────────── client/src/app
   ├─ pages (route groups: auth, operations, revenue, training, admin, portal, system)
   ├─ /api/health                      config readiness, no DB query (/api/v1/health does SELECT 1)
   └─ /api/v1/[...path]  → dispatch()  ───────────── client/src/server/api
            │  rate limit → CSRF/origin → session auth → role check
            ▼
        Feature route handlers ───────────────────── client/src/server/features/*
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
| Cloud (primary) | Cloudflare Workers via OpenNext (`client/wrangler.jsonc`, `scripts/cloudflare.mjs`) | Hyperdrive binding `HYPERDRIVE` (query cache **disabled**) as `forge_runtime` |
| Self-hosted / LAN | `next start` on Node 24 behind Caddy, nginx or Cloudflare Tunnel (`deploy/`) | `FORGE_DATABASE_URL` (`forge_runtime`, TLS `verify-full`) |
| Demo | Browser-only, `NEXT_PUBLIC_FORGE_MODE=demo` | none — in-memory fixtures in `client/src/demo` |

## 2. Component relationships (server layers)

Dependencies flow downward only: `app → server/api → server/features → server/services | server/domain → server/platform`.

| Directory | Responsibility |
| --- | --- |
| `client/src/app` | App Router pages by domain route group; `api/v1/[...path]/route.ts` delegates every verb to `dispatch()` |
| `client/src/components` | UI: `ui/` primitives, `layout/` (`app-shell.tsx` nav/shell), `members/`, `dashboard/`, `settings/`, `billing/` |
| `client/src/lib` | Client-side: `auth/session-context.tsx` (`useSession`, `apiFetch`, CSRF), `api/` (openapi-fetch + generated `schema.d.ts`), `customization/`, `theme/`, `pwa/`, `data/mode.ts` |
| `client/src/demo` | Demo-mode store and fixtures (no server writes) |
| `client/src/server/api` | `dispatch.ts` (pipeline), `router.ts` (specificity matcher), `registry.ts` (all routes), `context.ts` (Context, ETag/If-Match, cookies), `input.ts` (validation), `pagination.ts` (keyset), `problem.ts` (RFC 7807 errors) |
| `client/src/server/features` | One file per domain exporting `xxxRoutes: Route[]`; owns its SQL, validation, transactions and audit events |
| `client/src/server/features/identity` | Setup, login, session cookies, CSRF, throttling, password change, branch switch, Owner TOTP MFA |
| `client/src/server/domain` | Roles/role groups (`access.ts`) and branch-local gym-day date math (`dates.ts`) |
| `client/src/server/services` | Cross-cutting: `audit.ts`, `idempotency.ts` |
| `client/src/server/platform` | `postgres.ts` (pool/Hyperdrive, nested SAVEPOINT transactions, COPY streams), `supabase-auth.ts`, `supabase-fetch.ts`, `crypto.ts`, `outbound-security.ts` (SSRF guard), `provider-crypto.ts`, `biometric-idms.ts`, `biometric-punches.ts` |
| `supabase/migrations` | Schema, roles, grants, invariants, PL/pgSQL routines, cron job |
| `supabase/functions/forge-csv-preview` | Deno edge function: streaming CSV validation into `import_previews` as `forge_importer` |

## 3. Request lifecycle (`server/api/dispatch.ts`)

1. Reject method-override headers, bad/NUL path segments, unsafe path params (>128 chars or injection chars).
2. Match route by method + segment count, most literal segments wins (`router.ts`). Unknown → 404 problem.
3. In-memory burst rate limit per tier: auth 30/min per IP, writes 60/min, reads 180/min per session or IP.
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
- **CSV member import**: `POST /imports/members/preview` streams ≤5 MiB to the edge function with an HMAC (`branch:actor:time`, 60 s window); function validates/normalizes phones and writes `import_previews` via `forge.create_import_preview`. Owner applies with `POST /imports/{id}/apply` → `forge.apply_import_preview`.
- **Biometrics (M5)**: Owner configures TimeWatch iDMS connector (AES-256-GCM-encrypted API key) → device sync, member↔device-user mappings, punch pull/ingest → `classifyBiometricPunch` → attendance or manual review queue; revoke/reinstate devices; branch reconciliation.
- **External connectors (M5)**: payment webhooks `POST /webhooks/payments/{branchId}` (public, HMAC-SHA256 verified, replay-safe events → invoice reconciliation); reminder queue (`reminder_jobs`, opt-in `messaging_consents`, exponential backoff, dispatched via `POST /integrations/reminders/dispatch`); accounting CSV export.
- **Privacy**: member export/anonymize, retention due list + confirm-delete (scrubs assessments, writes `privacy_action_tombstones`), legal holds, data-subject privacy exports by token, portal deletion requests. Tombstones are replayed after backup restore (`client/scripts/backup.mjs`, `supabase/recovery/replay-tombstones.sql`).
- **Client data access**: pages call `useSession().apiFetch` (adds CSRF, handles 401/password-change); in demo mode the same pages read `useDemoStore()`.

## 5. Key architectural decisions

1. **One origin, one deployable** — UI and BFF in the same Next.js app; no separate API service (the earlier ASP.NET Core backend was removed in commit `f5c50ed`; `DECISIONS.md`/`STATUS.md` still describe it historically).
2. **SQL-first, no ORM** — features write parameterized SQL through a tiny `Database` interface (`rows/one/transaction/copy`). Invariants live in PostgreSQL constraints, triggers and routines.
3. **Private schema + least-privilege roles** — `forge` schema is revoked from `anon`/`authenticated`; app uses `forge_runtime`, the edge function uses `forge_importer`, operator scripts use the admin URI. Supabase Data API is not used.
4. **Own session layer on top of Supabase Auth** — Supabase verifies passwords; Forge issues `forge_session` cookies bound to user + branch, enforces idle/absolute expiry, roles, Owner MFA, CSRF.
5. **Branch scoping everywhere** — every business row carries `branch_id`; queries filter by the session's active branch.
6. **Safe writes** — `Idempotency-Key` on money/enrollment writes (`services/idempotency.ts`), ETag/`If-Match` optimistic concurrency on mutable records, append-only ledgers, audit events in the same transaction.
7. **Contract-first API** — `docs/openapi.json` is the contract; `src/lib/api/schema.d.ts` is generated; `__tests__/server/api-contract.test.ts` checks registered routes against it.
8. **Branch-local time** — dates are `gym_day` strings; `pg` parsers keep `date`, `bigint`, `numeric` as strings (money is integer minor units).
9. **Security by default** — strict CSP/HSTS headers (`next.config.ts`), SSRF guard for all outbound connector calls, encrypted provider secrets, service worker never caches API or authenticated HTML.
10. **Demo mode** — same UI against an in-browser store for sales/demo and E2E regression without a backend.

See [SUPABASE_CLOUDFLARE.md](SUPABASE_CLOUDFLARE.md) (setup/deploy), [HTTPS_DEPLOYMENT.md](HTTPS_DEPLOYMENT.md) (proxies), [RUNBOOK.md](RUNBOOK.md) (operations), [dependency-map.md](dependency-map.md), [business-domains.md](business-domains.md).
