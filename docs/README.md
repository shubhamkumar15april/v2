# Forge Documentation & Workspace Index

## Repository Structure

```text
.
├── .github/workflows/       CI pipeline (lint, typecheck, Vitest, Cloudflare bundle, local Supabase E2E)
├── client/                  Next.js App Router UI + `/api/v1` BFF + OpenNext Cloudflare Worker
│   ├── e2e/                 Playwright end-to-end acceptance suites (`m1-demo`, `m2-server`, `m3-operations`)
│   ├── public/              PWA assets (`manifest.webmanifest`, `sw.js`, `_headers`, icons)
│   ├── scripts/             Operational CLIs (`cloudflare.mjs`, `supabase-setup.mjs`, `backup.mjs`, `dev-demo.mjs`)
│   └── src/
│       ├── app/             Next.js App Router organized by domain Route Groups:
│       │   ├── (auth)/      `/login`, `/setup`
│       │   ├── (operations)/`/overview`, `/members`, `/enroll`, `/attendance`, `/classes`
│       │   ├── (revenue)/   `/billing`, `/plans`, `/renewals`, `/leads`, `/expenses`
│       │   ├── (training)/  `/trainers`, `/workouts`, `/assessments`, `/inventory`, `/assets`, `/announcements`
│       │   ├── (admin)/     `/accounts`, `/audit`, `/retention`, `/admin/reconciliation`, `/insights`, `/reports`, `/settings`, `/my-account`
│       │   ├── (portal)/    `/portal`
│       │   ├── (system)/    `/403`, `/404`, `/offline`
│       │   └── api/         `/api/health` and `/api/v1/[...path]` BFF entrypoint
│       ├── components/
│       │   ├── ui/          Domain-agnostic design-system primitives (`button`, `card`, `confirm-dialog`, `stat-card`, `status-badge`)
│       │   ├── layout/      App shell chrome, page header, section customizer, not-found view
│       │   ├── members/     Member-scoped UI (`member-combobox`, `member-status-badge`)
│       │   ├── dashboard/   Executive KPI & command center panels
│       │   └── settings/    Appearance, desk layout, and account security panels
│       ├── demo/            Browser-only Demo Mode fixtures, types, and state store
│       ├── lib/             Typed OpenAPI client, session/auth context, formatting, PWA, theme utilities
│       ├── server/          Clean-layered BFF (`api/`, `domain/`, `features/`, `platform/`, `services/`)
│       ├── styles/          Tailwind v4 theme tokens & Liquid Glass surfaces (`globals.css`)
│       └── __tests__/       Vitest unit & integration suites (`server/`, `ui/`, `setup.ts`)
├── docs/                    Architecture, contracts, specifications, runbooks, and verification logs
└── supabase/                PostgreSQL schema migrations, Edge Functions (`forge-csv-preview`), recovery SQL
```

## Key Documents

- **Onboarding set:** [`folder-map.md`](folder-map.md) · [`technology-stack.md`](technology-stack.md) · [`business-domains.md`](business-domains.md) · [`dependency-map.md`](dependency-map.md) · [`context-loading-guide.md`](context-loading-guide.md) · root [`CLAUDE.md`](../CLAUDE.md)
- **Architecture & Deployment:** [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`SUPABASE_CLOUDFLARE.md`](SUPABASE_CLOUDFLARE.md) · [`HTTPS_DEPLOYMENT.md`](HTTPS_DEPLOYMENT.md) · [`RUNBOOK.md`](RUNBOOK.md)
- **API Contract:** [`openapi.json`](openapi.json)
- **Product & Governance:** [`FORGE_SPEC.md`](FORGE_SPEC.md) · [`ACCEPTANCE.md`](ACCEPTANCE.md) · [`DECISIONS.md`](DECISIONS.md) · [`REQUIREMENT_TRACEABILITY_MATRIX.md`](REQUIREMENT_TRACEABILITY_MATRIX.md) · [`TECHNICAL_RISK_REGISTER.md`](TECHNICAL_RISK_REGISTER.md) · [`PROJECT_IMPLEMENTATION_PLAN.md`](PROJECT_IMPLEMENTATION_PLAN.md)
- **Verification Ledger:** [`STATUS.md`](STATUS.md)
