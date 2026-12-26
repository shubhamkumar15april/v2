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
| [../infra](../infra/README.md) | Docker, proxies, observability and Supabase assets; migration rules |
| [runbooks/operations.md](runbooks/operations.md) | Releases, rollback, incidents, key rotation |
| [runbooks/supabase-cloudflare.md](runbooks/supabase-cloudflare.md) | Supabase setup, Worker deploy, backup and restore (current hosting) |
| [runbooks/https-proxies.md](runbooks/https-proxies.md) | Custom domains, Cloudflare Tunnel, Caddy and nginx |
| [runbooks/analytics-production.md](runbooks/analytics-production.md) | Putting the Python analytics service in production: host, tunnel, logins, checks, on and off (prepared, not deployed) |
| [architecture/target-architecture.md](architecture/target-architecture.md) | The .NET target: decisions, domain model, solution layout, porting map |
| [architecture/security.md](architecture/security.md) | Security controls, crypto formats (`frg_hd1` §6), audit findings |
| [architecture/analytics.md](architecture/analytics.md) | Daily rollups and the Python analytics service (ADR 0009), used by both backends: design, roles, measured query cost |
| [architecture/api-review.md](architecture/api-review.md) | Every API operation: role, callers, decision; consolidation, API security gaps and open proposals (2026-12-23) |
| [architecture/api-platform.md](architecture/api-platform.md) | The API today: 166 operations, one read per page, request limits, both backends, poolers, measurements and open questions (2026-12-25) |
| [architecture/public-api.md](architecture/public-api.md) | API keys and what outside programs may use |
| [architecture/data-flow.md](architecture/data-flow.md) | How a request flows: screen → module `api/` → `apiFetch` → BFF or .NET use case → store |
| [architecture/loading-strategy.md](architecture/loading-strategy.md) | What each screen loads and when: requests, JavaScript size, paging, rules for new screens |
| [architecture/role-access.md](architecture/role-access.md) | Who sees what: roles, screens and branches |
| [architecture/navigation.md](architecture/navigation.md) | Navigation as built (`shared/navigation`); [navigation-review.md](architecture/navigation-review.md) records the applied review |
| [architecture/member-onboarding.md](architecture/member-onboarding.md) | Enroll and pay (new member, existing member or lead) and the enquiry form |
| [architecture/paper-form-scanning.md](architecture/paper-form-scanning.md) | Plan, not built: moving old paper forms into Forge, and filling the new member form from a photo |
| [architecture/payments-and-integrations.md](architecture/payments-and-integrations.md) | Pay now through Razorpay: design, rules, set-up; what every connection really does; open decisions |
| [architecture/all-branches-view.md](architecture/all-branches-view.md) | The owner's Branches page: managing, closing and comparing branches |
| [architecture/project-size.md](architecture/project-size.md) | Generated files (what makes them, what is safe to delete), what uses disk and tokens, and which documents are implemented |
| [archive/](archive/README.md) | Finished plans and reviews, kept as history: not needed for daily work |
| [architecture/workflow-simplification.md](architecture/workflow-simplification.md) | Desk workflows (Enroll and pay, renew, freeze, collect payment, check-in, counter sale): current and proposed steps, UPI QR, printable invoice, open policy questions |
| [audit/](audit/FINDINGS.md) | System audit records: `FINDINGS.md`, `VERIFICATION.md`, `SYSTEM_AUDIT.md`, `DATAFLOW.md`, `WORKFLOWS.md`, `UX_REVIEW.md`; scope for an outside security test: `EXTERNAL_TEST_SCOPE.md` |
| [migration/tracker.md](migration/tracker.md) | **Migration status.** Done, in progress, blocked, with evidence |
| [migration/online-database-plan.md](migration/online-database-plan.md) | The online database: 13 waiting updates, the second app in it, and the options |
| [migration/roadmap.md](migration/roadmap.md) | Phases, waves, cleanup priorities, technical debt |
| [migration/](migration/) | Porting detail: `api.md`, `current-architecture.md`, `data-and-jobs.md`, `deployment.md`, `cost-and-performance.md`, `risk-assessment.md` |
| [../tests/e2e](../tests/e2e/README.md) | Playwright framework: page objects, fixtures, Excel test data |
| [../tests/security](../tests/security/README.md) | Security tests: HTTP checks, OWASP ZAP scans, dependency audit |
| [../tests/performance](../tests/performance/README.md) | Performance tests: k6 smoke, load, stress, spike, soak and mixed against the A10.2 budgets |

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
│   ├── observability/           Grafana dashboards and alert rules as code (API, worker, Python)
│   ├── proxy/                   nginx, caddy, cloudflared
│   └── supabase/                migrations, edge function, recovery SQL (coexistence only)
├── tests/
│   ├── e2e/                     Playwright browser acceptance framework
│   ├── security/                HTTP security checks, OWASP ZAP, dependency audit
│   └── performance/             k6 load, stress, spike and soak tests
├── docs/                        product/, architecture/, adr/, runbooks/, migration/, audit/, archive/
├── .github/                     workflows (ci-web, ci-api, nonfunctional, deploy-web), CODEOWNERS, templates, dependabot
└── package.json                 root scripts → apps/web
```

Each app documents its own folders and rules: [apps/web/README.md](../apps/web/README.md), [infra/README.md](../infra/README.md), [apps/api/README.md](../apps/api/README.md), [apps/analytics/README.md](../apps/analytics/README.md), [tests/e2e/README.md](../tests/e2e/README.md), [tests/security/README.md](../tests/security/README.md), [tests/performance/README.md](../tests/performance/README.md).

## History

An earlier ASP.NET backend (`server/Forge.sln`) was removed in `f5c50ed`. It and its ledgers are only in git history (`git show e687849:docs/DECISIONS.md`). The open `D-*` policy defaults are in [architecture/domains.md](architecture/domains.md).
