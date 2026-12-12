# Forge technology stack

## Languages

| Language | Where |
| --- | --- |
| TypeScript 5.9 (strict) | `client/src` (UI + server BFF), edge function, tests |
| SQL / PL/pgSQL | `supabase/migrations`, `supabase/recovery` |
| JavaScript (ESM `.mjs`) | `client/scripts` operator CLIs, `client/public/sw.js` |
| CSS (Tailwind v4) | `client/src/styles/globals.css` |

## Runtime and frameworks

| Item | Version / notes |
| --- | --- |
| Node.js | **24 LTS** (`.nvmrc`, `engines >=24 <25`) |
| Next.js | **16.4.6**, App Router, built with `--webpack` (not Turbopack). API route uses `runtime = "nodejs"`. Breaking changes vs older Next — see `client/AGENTS.md` |
| React | 19.3.1 |
| Tailwind CSS | 4.3 via `@tailwindcss/postcss`; `class-variance-authority`, `clsx`, `tailwind-merge` |
| UI libs | Radix Dialog/Slot, `lucide-react` icons, local fonts (`@fontsource/inter`, `plus-jakarta-sans`) |
| Validation | Hand-written validators in `server/api/input.ts`; `zod` 4 available |
| Phone numbers | `libphonenumber-js` (app and edge function) |

## Data and identity

| Item | Notes |
| --- | --- |
| Database | Supabase PostgreSQL (local config: major 17). Private `forge` schema. Extensions: `pg_trgm`, `btree_gist`, `pg_cron` |
| DB driver | `pg` 8 + `pg-copy-streams` (COPY exports). No ORM |
| Auth | Supabase Auth (`@supabase/supabase-js`, `@supabase/ssr`) for password verification; Forge-owned session cookies, CSRF and TOTP MFA |
| Scheduler | Supabase Cron (`pg_cron`) job `forge-maintenance`, every 15 min |
| Edge function | Deno, `forge-csv-preview` (`npm:csv-parse`, `npm:pg`, `npm:libphonenumber-js`) |
| Message queues | None. Reminder delivery uses a DB-backed queue table (`reminder_jobs`) |

## Infrastructure

| Item | Notes |
| --- | --- |
| Cloudflare Workers | Production host via `@opennextjs/cloudflare` + `wrangler` 4; assets binding; `nodejs_compat` |
| Cloudflare Hyperdrive | Worker → Supabase Postgres pooling (cache disabled) |
| Self-hosted option | Node `next start` behind Caddy 2 / nginx / Cloudflare Tunnel (`deploy/`) |
| PWA | Hand-written service worker; never caches API or authenticated HTML |
| CI | GitHub Actions (`.github/workflows/ci.yml`), SHA-256 object-format checkout |

## Build, test, tooling

| Tool | Use |
| --- | --- |
| npm (root proxies to `client/`) | `npm ci --prefix client` to install |
| ESLint 9 + `eslint-config-next` | `npm run lint` |
| `tsc --noEmit` | `npm run typecheck` |
| Vitest 5 + jsdom + Testing Library | `npm test` (`client/src/__tests__`) |
| Playwright 1.65 + `@axe-core/playwright` | `test:e2e` (demo), `test:e2e:server` (live Supabase, port 3005) |
| `openapi-typescript` / `openapi-fetch` | `gen:api` regenerates `src/lib/api/schema.d.ts` from `docs/openapi.json` |
| Supabase CLI v3 | `supabase start`, `db push`, `functions deploy` |

## Major dependencies at a glance

`next`, `react`, `pg`, `@supabase/supabase-js`, `@supabase/ssr`, `openapi-fetch`, `zod`, `libphonenumber-js`, `lucide-react`, `@radix-ui/*`, `tailwindcss`; dev: `@opennextjs/cloudflare`, `wrangler`, `vitest`, `@playwright/test`, `openapi-typescript`.

## Historical note

The original plan (Nov 2026) used an ASP.NET Core 10 API, EF Core, NodaTime and self-hosted PostgreSQL 18 (`server/Forge.sln`). That backend no longer exists in the repo; references in `DECISIONS.md`, `STATUS.md` and the traceability matrix are history, not current architecture.
