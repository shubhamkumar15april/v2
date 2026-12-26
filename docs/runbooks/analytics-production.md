# Analytics in production

Status: **prepared 2026-12-24, not deployed.** Everything below was checked only as configuration (`docker compose config`)
and with the service on a local PostgreSQL 17. Nobody has run it against the online database or a real tunnel.

What it gives: the reports and the branch comparison read small daily summaries instead of the ledgers, and "Accounts by
month" gets an Excel download. Without it everything keeps working on the ledgers, and the Excel button stays hidden.

Design and measured cost: [analytics.md](../architecture/analytics.md). Files:
[`compose.analytics.yaml`](../../infra/docker/compose.analytics.yaml) and
[`analytics.env.example`](../../infra/docker/analytics.env.example).

```
Cloudflare Worker (BFF) ── service token ──► Cloudflare Access ──► tunnel ──► analytics:8090 ──► rollup tables
                                                                          same process, hourly ──► changed days ──┘
```

## 1. Before you start

- [ ] The online database has every migration up to `20261221090000_analytics_rollups.sql`. It creates the tables and the
      two logins. Follow [online-database-plan.md](../migration/online-database-plan.md); do not apply this one alone.
- [ ] A small Linux host with Docker: 1 CPU and 1 GB of memory are enough (the two containers are capped at 512 MB in
      all). Put it in the database's region. It needs no incoming port at all, so close them in its firewall.
- [ ] The Cloudflare account that runs the web app, with Zero Trust turned on.
- [ ] Two passwords and one service token, each made separately:
      `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. Keep them in the password manager.

## 2. Database logins

The migration creates `forge_analytics` (reads the summaries only) and `forge_rollup` (reads the few source columns it
adds up, and writes the summaries) without a password, so nobody can sign in with them yet. Set both once, from a
trusted computer, with the admin address in the environment and never in a file:

```bash
docker build -f infra/docker/Dockerfile.analytics -t forge-analytics:local .
docker run --rm -e FORGE_ANALYTICS_ADMIN_URL -e FORGE_ANALYTICS_ROLE_PASSWORD -e FORGE_ROLLUP_ROLE_PASSWORD \
  forge-analytics:local set-role-passwords
```

The same command changes a password later. The admin address never goes to the analytics host.

## 3. Tunnel and access policy

In Cloudflare Zero Trust:

1. **Networks › Tunnels**: create a tunnel of the *cloudflared* type and copy its token. Give it one public hostname, for
   example `analytics.forge.example`, with the service `http://analytics:8090`.
2. **Access › Service credentials**: create a service token, "forge-web". Copy its client ID and secret.
3. **Access › Applications**: add a self-hosted application for that hostname with **one** policy, action *Service Auth*,
   which includes only that service token. Do this before starting the tunnel: without it, the only lock is the
   service's own token.

## 4. The host

Copy the repository (or only `apps/analytics` and `infra/docker`), then fill in the settings:

```bash
cp infra/docker/analytics.env.example infra/docker/.env.analytics && chmod 600 infra/docker/.env.analytics
```

Do the first rollup by itself. It goes through the whole history once, so run it at a quiet hour; two years of a busy
branch took 6 to 8 seconds in the measurement. Then start the service:

```bash
C="docker compose -f infra/docker/compose.analytics.yaml --env-file infra/docker/.env.analytics"
$C build
$C run --rm --no-deps analytics rollup
$C up -d
$C ps      # analytics must be "healthy"
```

## 5. Check it before the app uses it

| From | Request | Must answer |
| --- | --- | --- |
| Anywhere, no headers | `https://analytics.forge.example/health` | Access refuses it (403 or its sign-in page) |
| With the service token's two headers | the same | `{"status":"ok"}` |
| With those two, but no `Authorization` | `/v1/insights/monthly?from=2026-11-01&to=2026-11-30` | 401 |

If the first one answers `ok`, the access policy is missing: stop the tunnel (`$C stop cloudflared`) and repeat step 3.

## 6. Turn it on

In `apps/web`, one secret at a time (`npx wrangler secret put <NAME>`):

| Setting | Value |
| --- | --- |
| `FORGE_ANALYTICS_URL` | `https://analytics.forge.example` |
| `FORGE_ANALYTICS_TOKEN` | the same value as on the host |
| `FORGE_ANALYTICS_ACCESS_CLIENT_ID`, `FORGE_ANALYTICS_ACCESS_CLIENT_SECRET` | the Access service token |
| `FORGE_ANALYTICS_INSIGHTS` | `on`, last, after a day of the others |

- The **first four** turn on the Excel download.
- The **last one** makes the insights and Accounts by month read the summaries.
- The **branch comparison** needs none of them. It reads the summaries straight from the database as soon as every
  branch's are under 90 minutes old.

Compare before the last step: with it off, note one month of Accounts by month; turn it on; the figures must be the same.
The .NET API takes the same settings as `Forge__Analytics__Url`, `__Token`, `__AccessClientId`, `__AccessClientSecret` and
`__Insights`, and uses the service for the same three things.

## 7. Turn it off

`FORGE_ANALYTICS_INSIGHTS=off` returns the reports to the ledgers at once. Removing `FORGE_ANALYTICS_TOKEN` also hides the
Excel button. `$C down` stops the host's part; the comparison goes back to the ledgers within 90 minutes. No data is
lost: the summaries can always be made again.

## 8. Running it

- **Is it working?** `$C logs --since 2h analytics` shows a rollup each hour. A run that failed is tried again at the next one,
  and catches up on the days it missed. If the summaries get too old, the app reads the ledgers by itself, so a stopped
  host makes reports slower, never wrong.
- **In Grafana:** set the `OTEL_` lines in `.env.analytics` ([observability](../../infra/observability/README.md)). The
  dashboard then shows the minutes since the last rollup, and an alert fires after 90.
- **After a data import or a correction of old rows:**
  `$C run --rm --no-deps analytics rollup --branch <id> --rebuild-from YYYY-MM-DD`.
- **Update:** fetch the new code, `$C build`, `$C up -d`. Raise `CLOUDFLARED_VERSION` with it.
- **Change the service's token:** set it on the host and in the web app one after the other; between the two, reports read
  the ledgers and Excel is unavailable.

## 9. Cost to watch

| What | Expected |
| --- | --- |
| Database | about 0.1 s per branch per run: 2.4 s a day for each branch on the hourly schedule |
| Data leaving the database | a few kB per report; the ledgers are added up inside the database |
| Host | one small server; the only new monthly bill |
| Tunnel and access policy | within Cloudflare's free plan at the time of writing; check the current limits |

Hourly is the production default here, to keep the database quiet. If you change `FORGE_ANALYTICS_SCHEDULE_SECONDS`, keep
`FORGE_ANALYTICS_MAX_STALENESS_SECONDS` about half as long again. Above one hour the branch comparison reads the ledgers
part of the time, because its own limit of 90 minutes is fixed.
