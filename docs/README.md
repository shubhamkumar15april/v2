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
| [architecture/target-architecture.md](architecture/target-architecture.md) | The .NET target: decisions, domain model, solution layout, porting map |
| [architecture/security.md](architecture/security.md) | Security controls, crypto formats (`frg_hd1` §6), audit findings |
| [architecture/analytics.md](architecture/analytics.md) | Daily rollups and the Python analytics service (ADR 0009): design, roles, measured query cost |
| [migration/tracker.md](migration/tracker.md) | **Migration status.** Done, in progress, blocked, with evidence |
| [migration/roadmap.md](migration/roadmap.md) | Phases, waves, cleanup priorities, technical debt |
| [migration/](migration/) | Porting detail: `api.md`, `current-architecture.md`, `data-and-jobs.md`, `deployment.md`, `cost-and-performance.md`, `risk-assessment.md` |
| [../tests/e2e](../tests/e2e/README.md) | Playwright framework: page objects, fixtures, Excel test data |
| [../tests/security](../tests/security/README.md) | Security tests: HTTP checks, OWASP ZAP scans, dependency audit |
| [../tests/performance](../tests/performance/README.md) | Performance tests: k6 smoke, load, stress, spike and soak against the A10.2 budgets |

## Repository layout

```text
forge/
├── apps/
│   ├── web/                     Next.js 16: UI (+ the legacy /api/v1 BFF in src/server until the .NET port completes)
│   ├── api/                     ASP.NET Core 10 modular monolith (Forge.slnx)
│   └── analytics/               Python reporting service over daily rollups (ADR 0009)
├── packages/api-contract/       openapi.json — the single API contract
├── infra/
│   ├── docker/                  Dockerfiles (api, worker, tools, web, analytics), compose.yaml
│   ├── observability/           Grafana dashboards and alert rules as code
│   ├── proxy/                   nginx, caddy, cloudflared
│   └── supabase/                migrations, edge function, recovery SQL (coexistence only)
├── tests/
│   ├── e2e/                     Playwright browser acceptance framework
│   ├── security/                HTTP security checks, OWASP ZAP, dependency audit
│   └── performance/             k6 load, stress, spike and soak tests
├── docs/                        product/, architecture/, adr/, runbooks/, migration/
├── .github/                     workflows (ci-web, ci-api, nonfunctional, deploy-web), CODEOWNERS, templates, dependabot
└── package.json                 root scripts → apps/web
```

Each app documents its own folders and rules: [apps/web/README.md](../apps/web/README.md), [apps/api/README.md](../apps/api/README.md), [apps/analytics/README.md](../apps/analytics/README.md), [tests/e2e/README.md](../tests/e2e/README.md), [tests/security/README.md](../tests/security/README.md), [tests/performance/README.md](../tests/performance/README.md).
