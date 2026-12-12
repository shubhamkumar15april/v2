# Forge folder map

The repo is small (~213 tracked files). Almost all on-disk size is ignored build output and dependencies — skip these: `client/node_modules/`, `client/.next*/`, `client/.open-next/`, `.wrangler/`, `client/test-results/`, `client/playwright-report/`, `supabase/.temp/`, `*.tsbuildinfo`.

## Top level

| Path | Purpose |
| --- | --- |
| `package.json` | Root script proxy — every script runs `npm --prefix client …` |
| `client/` | The whole application (Next.js UI + `/api/v1` BFF + Cloudflare Worker build) |
| `supabase/` | Database migrations, edge function, recovery SQL, local Supabase `config.toml` (Postgres 17) |
| `docs/` | Architecture, spec, OpenAPI contract, runbooks, status/decision ledgers |
| `deploy/` | Self-hosted HTTPS configs: `caddy/`, `nginx/` (LAN + public), `cloudflare/cloudflared-config.yml` (tunnel → `127.0.0.1:3000`) |
| `.github/workflows/ci.yml` | CI: lint, typecheck, Vitest, Cloudflare bundle, secret scan, Playwright vs local Supabase, demo E2E |
| `.env`, `.env.local` | Local secrets (git-ignored) — never read into docs or commit |

## `client/`

| Path | Purpose |
| --- | --- |
| `next.config.ts` | Security headers/CSP, cache rules |
| `wrangler.jsonc`, `open-next.config.ts` | Cloudflare Worker / OpenNext config |
| `vitest.config.mts`, `playwright*.config.ts` | Unit and E2E test config (`playwright.server.config.ts` = live server mode) |
| `AGENTS.md` | Auto-managed Next.js agent notice: read `node_modules/next/dist/docs/` before using Next APIs |
| `scripts/` | Operator CLIs: `supabase-setup.mjs` (roles + setup token), `backup.mjs` (encrypted backup/restore), `cloudflare.mjs` (build/preview/verify/deploy), `dev-demo.mjs` |
| `public/` | PWA: `sw.js`, `manifest.webmanifest`, `_headers`, icons |
| `e2e/` | Playwright suites: `m1-demo`, `m2-server`, `m3-operations` |

## `client/src/`

| Path | Purpose | Key entry points |
| --- | --- | --- |
| `app/layout.tsx` | Root layout, providers (session, demo store, theme, preferences) | — |
| `app/api/v1/[...path]/route.ts` | **Single API entry point** → `dispatch()` | ★ |
| `app/api/health/route.ts` | Liveness probe (no DB) | |
| `app/(auth)/` | `/login`, `/setup` | |
| `app/(operations)/` | `/overview`, `/members` (+`[id]`, `history`, `import`, `new`), `/enroll`, `/attendance`, `/classes` | `members/[id]/page.tsx` (largest page) |
| `app/(revenue)/` | `/billing` (+invoices/payments detail), `/plans`, `/renewals`, `/leads`, `/expenses` | |
| `app/(training)/` | `/trainers`, `/workouts`, `/assessments`, `/inventory`, `/assets`, `/announcements` | |
| `app/(admin)/` | `/accounts`, `/audit`, `/retention`, `/admin/reconciliation`, `/insights`, `/reports`, `/settings/[section]`, `/my-account` | |
| `app/(portal)/portal` | Member/trainer self-service portal | |
| `app/(system)/` | `/403`, `/404`, `/offline` | |
| `components/layout/app-shell.tsx` | Navigation, role-aware shell, branch switcher | ★ |
| `components/dashboard/command-center.tsx` | Overview KPIs/command center | |
| `components/members/member-workspace-panels.tsx` | Member detail panels (largest component) | |
| `components/settings/settings-hub.tsx` | Settings hub incl. biometrics + providers panels | |
| `lib/auth/session-context.tsx` | `SessionProvider`, `useSession`, `apiFetch`, CSRF store | ★ |
| `lib/api/schema.d.ts` | **Generated** from `docs/openapi.json` — do not hand edit | |
| `lib/customization/preferences.tsx` | Workspace/desk preferences, role presets | |
| `lib/data/mode.ts` | `demo` vs `server` mode switch | |
| `demo/demo-store.tsx` | In-browser demo backend | |
| `server/api/` | Dispatcher, router, registry, context, input validation, pagination, problems | `dispatch.ts`, `registry.ts` ★ |
| `server/features/` | Domain route modules (see business-domains.md) | |
| `server/features/identity/` | `routes.ts`, `session.ts`, `credentials.ts`, `mfa.ts` | `session.ts` ★ |
| `server/domain/` | `access.ts` (roles), `dates.ts` (gym days) | |
| `server/services/` | `audit.ts`, `idempotency.ts` | |
| `server/platform/` | DB, Supabase, crypto, SSRF guard, biometric device client | `postgres.ts` ★ |
| `styles/globals.css` | Tailwind v4 tokens, Liquid Glass themes | |
| `__tests__/server/`, `__tests__/ui/` | Vitest suites (contract, security, scale, biometrics, UI) | `api-contract.test.ts` |

## `supabase/`

| Path | Purpose |
| --- | --- |
| `migrations/20261207000100_forge_schema.sql` | Base schema (all core tables, constraints, grants) — largest SQL file |
| `migrations/…0200_server_auth.sql` … `…0800_auth_password_operations.sql` | Auth binding, member ops, membership lifecycle routines, privacy/reconciliation, CSV import roles/routines, cron schedule |
| `migrations/20261209000100…0400` | Security hardening, scale (maintenance checkpoints), M5 biometrics, M5 providers/integrations |
| `functions/forge-csv-preview/index.ts` | Deno edge function for CSV preview |
| `recovery/replay-tombstones.sql` | Post-restore privacy replay |

## `docs/`

| File | Use |
| --- | --- |
| `ARCHITECTURE.md`, `folder-map.md`, `technology-stack.md`, `business-domains.md`, `dependency-map.md`, `context-loading-guide.md` | Onboarding set |
| `openapi.json` | HTTP contract (5k lines — grep, don't read whole) |
| `FORGE_SPEC.md` | Product spec (2.8k lines; `FR-*`, `AC-*`, `D-*` IDs — grep by ID) |
| `SUPABASE_CLOUDFLARE.md`, `HTTPS_DEPLOYMENT.md`, `RUNBOOK.md` | Setup, deploy, ops |
| `DECISIONS.md`, `STATUS.md`, `ACCEPTANCE.md`, `REQUIREMENT_TRACEABILITY_MATRIX.md`, `TECHNICAL_RISK_REGISTER.md`, `PROJECT_IMPLEMENTATION_PLAN.md` | Governance ledgers; partly describe the removed .NET backend |
