# Forge dependency map

Forge is one deployable (Next.js app) plus database-resident logic and one edge function. "Services" below are runtime components, not microservices.

## Runtime component dependencies

```text
Browser UI ──► Next.js pages ──► lib/auth/session-context (apiFetch) ──► /api/v1 BFF
/api/v1 BFF ──► Supabase Postgres (forge_runtime)          [every request except early rejects and anonymous /session probes]
            ──► Supabase Auth (GoTrue)                     [login, setup, password ops, claim verification]
            ──► Edge fn forge-csv-preview (HMAC)           [CSV preview only]
            ──► TimeWatch iDMS HTTP API                    [biometrics, Owner-configured]
            ──► Payment / SMS / WhatsApp / email providers [reminders dispatch, outbound only]
Payment provider ──► /api/v1/webhooks/payments/{branchId}  [inbound, HMAC-SHA256]
Edge fn forge-csv-preview ──► Supabase Postgres (forge_importer)
pg_cron ──► forge.run_maintenance() (inside Postgres)
Operator scripts (client/scripts) ──► Postgres admin URI, Supabase Auth admin, pg_dump/psql, wrangler
Cloudflare Worker ──► Hyperdrive ──► Supabase Postgres
```

## Internal module dependencies (`client/src/server`)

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

## Shared libraries (client side)

| Module | Used by |
| --- | --- |
| `lib/auth/session-context.tsx` | ~42 pages/components (all server-mode data access) |
| `demo/demo-store.tsx` | ~46 pages/components (demo mode) |
| `components/ui/*` | All pages |
| `components/layout/app-shell.tsx`, `page-header.tsx` | All authenticated pages |
| `lib/customization/preferences.tsx` | Overview, section customizers, settings |
| `lib/api/schema.d.ts` (generated) | `lib/api/client.ts`, typed calls |

## Database-resident logic

| Routine | Called by |
| --- | --- |
| `forge.run_maintenance()` | pg_cron every 15 min; operator manually |
| `forge.run_membership_lifecycle()`, `forge.reconcile_member()`, `forge.append_membership_event()`, `forge.cancel_membership()` | maintenance + membership features |
| `forge.member_access_status()` | check-in |
| `forge.reconcile_ledgers()` | maintenance, reconciliation run endpoint |
| `forge.retention_candidates()` | privacy/retention |
| `forge.create_import_preview()` / `forge.apply_import_preview()` | edge function / imports apply |
| `forge.provisioned_auth_user()` | identity provisioning |

## External systems

| System | Purpose | Config |
| --- | --- | --- |
| Supabase Postgres | System of record | `FORGE_DATABASE_URL` / Hyperdrive; `FORGE_MIGRATION_DATABASE_URL` (operator) |
| Supabase Auth | Password verification, user provisioning | `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` |
| Supabase Edge Functions | CSV preview | `FORGE_IMPORT_SECRET`, `FORGE_IMPORT_DATABASE_URL` |
| Supabase Cron | Maintenance scheduling | migration `…0700_schedule_jobs.sql` |
| Cloudflare Workers + Hyperdrive | Hosting | `FORGE_HYPERDRIVE_ID`, Worker secrets |
| TimeWatch iDMS | Biometric devices | stored encrypted per branch (`biometric_connectors`) |
| Payment/SMS/WhatsApp/email providers | Webhooks, reminders | stored encrypted (`provider_connectors`); disconnected by default |
| GitHub Actions | CI | `.github/workflows/ci.yml` |

Other secrets: `FORGE_APP_SECRET` (signing), `FORGE_MFA_KEY_ID`/`FORGE_MFA_KEYS`, `FORGE_BACKUP_KEY_ID`/`FORGE_BACKUP_KEYS`, `FORGE_TRUST_PROXY`, `FORGE_ALLOWED_ORIGINS`, `FORGE_DB_POOL_MAX`, `FORGE_DB_QUERY_TIMEOUT_MS`, `NEXT_PUBLIC_FORGE_MODE`.
