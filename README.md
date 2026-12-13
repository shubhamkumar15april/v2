# Forge

Forge is a multi-branch gym management system: members, memberships and plans, billing, check-ins, classes, trainers, leads, privacy, reports and a member portal.

| Part | Technology | Folder |
| --- | --- | --- |
| Frontend (PWA) | Next.js 16, React 19, TypeScript, Tailwind v4 | [`apps/web`](apps/web) |
| API | C# / ASP.NET Core 10 modular monolith, EF Core + Npgsql, Hangfire | [`apps/api`](apps/api) |
| Contract | OpenAPI 3.1 (`/api/v1`) | [`packages/api-contract`](packages/api-contract) |
| Infrastructure | Docker, PostgreSQL 17, Cloudflare (Workers + Tunnel), nginx/Caddy | [`infra`](infra) |

> **Current state:** the Next.js app still serves the API too (legacy BFF on Supabase) while operations move to the C# API module by module. See [`docs/migration/MigrationTracker.md`](docs/migration/MigrationTracker.md) and the decisions in [`docs/adr/`](docs/adr/README.md).

## Getting started

Requirements: Node.js 24 LTS. For the API, also .NET SDK 10.0.x and Docker.

```sh
npm ci --prefix apps/web
npm run start:demo        # browser-only demo with fictional data: http://localhost:3000/overview
```

For server mode against Supabase:
1. Copy [`apps/web/.env.example.local`](apps/web/.env.example.local) to `apps/web/.env.local` and fill it in. Never commit it.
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
npm run verify                         # web: lint, typecheck, Vitest, production build
npm run test:e2e                       # web: demo-mode browser suite
dotnet format apps/api/Forge.slnx --verify-no-changes
```

CI: `.github/workflows/ci-web.yml`, `ci-api.yml`. Releases: `deploy-web.yml` (see [docs/runbooks/operations.md](docs/runbooks/operations.md)).

## Documentation

Everything is indexed in [docs/README.md](docs/README.md), including the folder map and the rules each folder follows. Contributor and AI-assistant guide: [CLAUDE.md](CLAUDE.md). Product specification: [docs/product/spec.md](docs/product/spec.md).
