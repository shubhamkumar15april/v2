# Forge

Forge is a multi-branch gym management system: members, memberships and plans, billing, check-ins, classes, trainers, leads, privacy, reports and a member portal.

| Part | Technology | Folder |
| --- | --- | --- |
| Frontend (PWA) | Next.js 16, React 19, TypeScript, Tailwind v4 | [`apps/web`](apps/web) |
| API | C# / ASP.NET Core 10 modular monolith, EF Core + Npgsql, Hangfire | [`apps/api`](apps/api) |
| Analytics | Python 3.13 reporting service over daily rollups (FastAPI, polars, DuckDB; ADR 0009) | [`apps/analytics`](apps/analytics) |
| Contract | OpenAPI 3.1 (`/api/v1`) | [`packages/api-contract`](packages/api-contract) |
| Infrastructure | Docker, PostgreSQL 17, Cloudflare (Workers + Tunnel), nginx/Caddy | [`infra`](infra) |
| Browser tests | Playwright: page objects, fixtures, Excel test data | [`tests/e2e`](tests/e2e) |
| Security tests | HTTP security checks, OWASP ZAP, dependency audit | [`tests/security`](tests/security) |
| Performance tests | k6 smoke, load, stress, spike, soak (A10.2 budgets) | [`tests/performance`](tests/performance) |
| Documentation | Product spec, architecture, ADRs, runbooks, migration status | [`docs`](docs) |

> **Current state:** the Next.js app still serves the API too (legacy BFF on Supabase) while operations move to the C# API module by module. See [`docs/migration/tracker.md`](docs/migration/tracker.md) and the decisions in [`docs/adr/`](docs/adr/README.md).

## Getting started

Requirements: Node.js 24 LTS. For the API, also .NET SDK 10.0.x and Docker.

```sh
npm ci --prefix apps/web
npm run start:demo        # browser-only demo with fictional data: http://localhost:3000/overview
```

For server mode against Supabase:
1. Copy [`apps/web/.env.example`](apps/web/.env.example) to `apps/web/.env.local` and fill it in. Never commit it.
2. Follow [docs/runbooks/supabase-cloudflare.md](docs/runbooks/supabase-cloudflare.md).
3. Run `npm run dev`, then open `/setup` (first run) or `/login`.

API:

```sh
cd apps/api
dotnet tool restore
dotnet build Forge.slnx
dotnet test --solution Forge.slnx      # PostgreSQL 17 suites need Docker
```

## Checks

```sh
npm run verify                         # web: lint, format, typecheck, Vitest, production build
npm run test:e2e                       # browser suite against the demo build (tests/e2e)
npm run test:e2e:server                # browser suite against a running server stack (tests/e2e/README.md)
npm run test:security                  # security checks against a running server (tests/security/README.md)
npm run perf:smoke                     # k6 smoke run against a running server (tests/performance/README.md)
dotnet format apps/api/Forge.slnx --verify-no-changes
```

CI: `.github/workflows/ci-web.yml`, `ci-api.yml`, `nonfunctional.yml` (security and performance). Releases: `deploy-web.yml` (see [docs/runbooks/operations.md](docs/runbooks/operations.md)).

## Documentation

Everything is indexed in [docs/README.md](docs/README.md), including the folder map and the rules each folder follows. Contributor and AI-assistant guide: [CLAUDE.md](CLAUDE.md). Product specification: [docs/product/spec.md](docs/product/spec.md).
