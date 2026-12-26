# infra — deployment and database assets

Everything needed to run Forge outside a developer's editor. Two hosting models live side by side during the
migration (see the root `CLAUDE.md`, "Reality check"):

- **Current (production):** Next.js UI + `/api/v1` BFF on Cloudflare Workers, database on Supabase. Uses `supabase/`.
- **Target:** ASP.NET Core API and worker on a self-hosted host behind Cloudflare Tunnel, PostgreSQL 17. Uses
  `docker/`, `proxy/` and `observability/`.

```text
infra/
├── docker/           Dockerfile.dotnet (targets api, worker, tools), Dockerfile.web, Dockerfile.analytics,
│                     compose.yaml (profiles: localdb, tools, analytics, grafana), .env.example,
│                     compose.analytics.yaml + analytics.env.example (analytics alone, for production)
├── proxy/            nginx/, caddy/ (LAN and public), cloudflared/ (Tunnel config)
├── observability/    Grafana Cloud dashboards and alert rules as code, validated in CI (own README)
└── supabase/
    ├── config.toml   Supabase CLI project (`npx supabase --workdir infra …`)
    ├── migrations/   the only DDL source during coexistence; production applies it with `supabase db push`
    ├── pending/      held-back migrations (PL/pgSQL drop, pg_cron unschedule); not applied (own README)
    ├── functions/    forge-csv-preview edge function (CSV import preview)
    └── recovery/     SQL used only on an isolated restore target
```

## Rules

- **Migrations:** never edit, rename or move a file in `supabase/migrations`: production tracks them by file name. Add a
  new timestamped file instead. The .NET baseline embeds the same files (`Dockerfile.dotnet` copies them).
- Always run `npx supabase --workdir infra db push --remote --dry-run` before a real push; releases do this in
  `.github/workflows/deploy-web.yml`.
- No new database functions (ADR 0004); declarative constraints, indexes and `REVOKE`s stay in SQL.
- Images build from the repository root (`docker build -f infra/docker/Dockerfile.dotnet --target api|worker|tools .`; web `Dockerfile.web`, analytics `Dockerfile.analytics`); the root
  `.dockerignore` keeps tests, docs and secrets out of the build context.
- `docker/.env` (copied from `docker/.env.example`) and `supabase/functions/.env` hold secrets: never commit them.

Runbooks: [docs/runbooks/](../docs/runbooks/) (Supabase and Cloudflare, HTTPS proxies, operations).
