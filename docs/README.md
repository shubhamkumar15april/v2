# Forge documentation

Forge is a multi-branch gym management system. Today the Next.js app in `apps/web` serves the UI **and** the `/api/v1` BFF on Supabase. The C# backend in `apps/api` is taking over the API module by module ([ADR 0002](adr/0002-dotnet-backend.md)). Start with the root [`CLAUDE.md`](../CLAUDE.md).

## Documents

| Document | Read it for |
| --- | --- |
| [architecture/overview.md](architecture/overview.md) | How the running system works: layers, request lifecycle, data flows, decisions, stack, dependencies |
| [architecture/domains.md](architecture/domains.md) | Business domains, tables, workflows, rules and open `D-*` policy defaults |
| [architecture/ai-context.md](architecture/ai-context.md) | What to read first and how to find code cheaply |
| [adr/](adr/README.md) | Architecture decision records |
| [product/spec.md](product/spec.md) | Product specification; grep requirement IDs (`FR-*`, `AC-*`, `D-*`) |
| [../packages/api-contract](../packages/api-contract/README.md) | The HTTP contract (`openapi.json`) and how both apps check it |
| [runbooks/operations.md](runbooks/operations.md) | Releases, rollback, incidents, key rotation |
| [runbooks/supabase-cloudflare.md](runbooks/supabase-cloudflare.md) | Supabase setup, Worker deploy, backup and restore (current hosting) |
| [runbooks/https-proxies.md](runbooks/https-proxies.md) | Custom domains, Cloudflare Tunnel, Caddy and nginx |
| [migration/](migration/README.md) | The .NET migration: tracker, roadmap, architecture, API, data and jobs, security, cost, deployment, risks, reviews |

## Repository layout

```text
forge/
├── apps/
│   ├── web/                     Next.js 16: UI (+ the legacy /api/v1 BFF in src/server until the .NET port completes)
│   └── api/                     ASP.NET Core 10 modular monolith (Forge.slnx)
├── packages/api-contract/       openapi.json — the single API contract
├── infra/
│   ├── docker/                  Dockerfiles (api, worker, tools, web), compose.yaml
│   ├── proxy/                   nginx, caddy, cloudflared
│   └── supabase/                migrations, edge function, recovery SQL (coexistence only)
├── docs/                        architecture/, adr/, runbooks/, product/, migration/
├── .github/                     workflows (ci-web, ci-api, deploy-web), CODEOWNERS, templates, dependabot
└── package.json                 root scripts → apps/web
```

### `apps/web/src`

| Folder | Contains | May import |
| --- | --- | --- |
| `app/` | Next.js routes only; each `page.tsx` re-exports a module screen. `app/api/v1` is the legacy BFF entry | `modules/<x>` (index only), `shared/` |
| `modules/<domain>/` | `screens/` (one per route; big ones split into `screens/<name>/{server-view,demo-view,shared}`), `components/`, `lib/`, `index.ts` (public surface) | own files, other modules via index, `shared/`, `generated/`, `demo/` |
| `shared/` | `ui/` primitives, `layout/` (app shell, page header), `api/` client, `auth/` session, `config/`, `customization/`, `lib/`, `pwa/`, `theme/` | `shared/`, `generated/` |
| `generated/` | `api-schema.d.ts` from the contract (never edit) | — |
| `demo/` | Demo-mode store and fixtures | `shared/`, `generated/` |
| `server/` | Legacy BFF (`api/`, `features/`, `services/`, `domain/`, `platform/`), deleted after the .NET port | — (UI never imports it) |

Modules: accounts, billing, biometrics, catalog, classes, dashboard, identity, imports, integrations, leads, members, memberships, operations, organization, portal, privacy, reports. The rules are enforced by ESLint (`apps/web/eslint.config.mjs`).

### `apps/api`

| Folder | Contains |
| --- | --- |
| `src/Host/` | `Forge.Api` (composition root, pipeline, auth, YARP fallback), `Forge.Worker` (Hangfire), `Forge.Tools` (db migrate/adopt/roles) |
| `src/BuildingBlocks/` | `Forge.SharedKernel`, `Forge.Domain`, `Forge.Application`, `Forge.Modularity` (module contract: `IForgeModule`, `ForgeAccess`, `JsonBody`), `Forge.Infrastructure` |
| `src/Modules/` | One project per domain, `Forge.Modules.<Name>` (today: Health) |
| `tests/` | Domain, Infrastructure (PostgreSQL 17 via Testcontainers), Api (pipeline, contract diff), Worker, Architecture |

The rules are enforced by `tests/Forge.Architecture.Tests`: building blocks never reference modules or hosts; modules never reference hosts or each other.

## Earlier reviews

Point-in-time records live in [migration/reviews/](migration/reviews/). That includes the 2026-12-13 documentation review that consolidated 51 Markdown files.
