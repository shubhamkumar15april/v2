# Architecture decision records

One file per decision. Add a new decision as the next number; supersede a record instead of editing an accepted one.

| ADR | Decision |
| --- | --- |
| [0001](0001-monorepo-structure.md) | Monorepo with apps, infra and packages |
| [0002](0002-dotnet-backend.md) | C# / ASP.NET Core 10 replaces the Next.js BFF |
| [0003](0003-self-hosted-postgresql-17.md) | Self-hosted PostgreSQL 17 |
| [0004](0004-no-plpgsql.md) | No PL/pgSQL: business logic lives in C# |
| [0005](0005-nextjs-frontend-on-cloudflare.md) | Next.js frontend, static or server-rendered, on Cloudflare |
| [0006](0006-cloudflare-tunnel-api-host.md) | Cloudflare Tunnel to the API host |
| [0007](0007-bunny-stream-video.md) | Bunny Stream for exercise videos and on-demand classes |
| [0008](0008-grafana-cloud-observability.md) | Grafana Cloud (free tier) for observability |
| [0009](0009-python-analytics.md) | Python analytics service over daily rollups (exception to 0002) |
