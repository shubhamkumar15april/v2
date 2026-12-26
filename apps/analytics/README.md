# forge-analytics

Python reporting and analytics for Forge, built to keep server and database cost low
([ADR 0009](../../docs/adr/0009-python-analytics.md), design and measurements in
[docs/architecture/analytics.md](../../docs/architecture/analytics.md)).

- **The database does small, incremental work.** `forge-analytics rollup` (every 15 minutes by default)
  recomputes only the gym days that changed and writes one row per branch and day into
  `forge.analytics_daily`, plus `analytics_daily_payment_methods` and `analytics_hourly_checkins`.
  It runs bounded `INSERT ... SELECT` statements through existing indexes, as the `forge_rollup` role.
  No database functions (ADR 0004).
- **Reports read only the rollups**, as the read-only `forge_analytics` role (no raw ledgers, no
  personal data), analyse them in memory with polars and DuckDB, and cache the result until the next
  rollup lands. Excel exports are rendered with xlsxwriter and cached on disk.
- **Internal service, one origin.** Browsers never call it: the BFF (`/api/v1/...`) calls it with a
  bearer token and the caller's resolved scope, and falls back to its own SQL on any error. No CORS.

## Folder map

```
apps/analytics/
├── pyproject.toml          dependencies, ruff and pytest settings; uv.lock pins every version
├── src/forge_analytics/
│   ├── config.py           settings from FORGE_ANALYTICS_* / FORGE_ROLLUP_* environment variables
│   ├── scope.py            caller scope and role groups (mirror of server/domain/access.ts)
│   ├── db.py               read pool and repository over the rollup tables (forge_analytics role)
│   ├── rollup.py           incremental rollup job (forge_rollup role)
│   ├── analysis.py         report computations (polars, DuckDB)
│   ├── exports.py          xlsx workbook export (xlsxwriter, formula-safe)
│   ├── cache.py            in-process result cache and on-disk file cache, keyed by rollup version
│   ├── api.py              FastAPI app: /health and /v1/... report endpoints
│   ├── telemetry.py        OpenTelemetry traces and metrics; does nothing until an OTLP address is set
│   └── cli.py              `forge-analytics` command (run, serve, rollup, schedule, export, set-role-passwords)
├── tests/                  pytest: unit tests on a fake repository; test_rollup_database.py runs
│                           against local Supabase inside a rolled-back transaction
└── benchmarks/measure_cost.py  before/after query cost at two years of volume (seeded and rolled back;
                               results in docs/architecture/analytics.md)
```

Container: `infra/docker/Dockerfile.analytics`; compose service `analytics`
(profile `analytics`) in `infra/docker/compose.yaml`. It runs `forge-analytics run`: service and rollups in one process.

## Endpoints (all `GET`, bearer token + `X-Forge-Role` / `X-Forge-Branch` headers)

| Path | Access | Returns |
| --- | --- | --- |
| `/health` | none | `{"status":"ok"}` |
| `/v1/insights/daily-totals?from&to` | management | period cash, refunds, expenses, check-ins and the attendance series (what `/api/v1/insights/summary` needs) |
| `/v1/insights/monthly?from&to` | management | month-by-month trend with payments by method, average active members, class fill rate (what the `monthly_accounts` report needs) |
| `/v1/insights/breakdowns?from&to` | management | payments by method, check-ins by weekday and hour |
| `/v1/owner/branch-totals?from&to` | owners | per-branch totals for the branches in `X-Forge-Branches`, totals per currency |
| `/v1/exports/summary.xlsx?from&to` | management | workbook: About, Accounts (rupees), Daily, Monthly, Payment methods, Check-ins by hour |

Every query filters by `branch_id`. Single-branch reports use the session branch only; an
`X-Forge-Branches` list is honoured for owners, and only on the owner endpoint. Answers are `503`
(`rollup-missing` / `rollup-stale`) when the branch has no rollup or it is older than
`FORGE_ANALYTICS_MAX_STALENESS_SECONDS` (default 3600), so the caller uses its SQL path instead.

## Configuration

| Variable | Used by | Meaning |
| --- | --- | --- |
| `FORGE_ANALYTICS_DATABASE_URL` | serve, export | `forge_analytics` connection (read-only) |
| `FORGE_ROLLUP_DATABASE_URL` | rollup, schedule | `forge_rollup` connection |
| `FORGE_ANALYTICS_TOKEN` | serve | shared secret; the BFF sends it as `Authorization: Bearer` (required, 32+ chars) |
| `FORGE_ANALYTICS_LOOKBACK_DAYS` | rollup | days before today recomputed on every run (default 2) |
| `FORGE_ANALYTICS_WATERMARK_OVERLAP_MINUTES` | rollup | overlap re-scanned behind the watermark (default 15) |
| `FORGE_ANALYTICS_SCHEDULE_SECONDS` | schedule | seconds between runs (default 900) |
| `FORGE_ANALYTICS_MAX_STALENESS_SECONDS` | serve | refuse reports older than this (default 3600) |
| `FORGE_ANALYTICS_REPORTS_DIR` | serve, schedule, export | report files and the export cache (default `reports`) |
| `FORGE_ANALYTICS_CACHE_ENTRIES`, `FORGE_ANALYTICS_POOL_MAX` | serve | cache size (512), read pool size (4) |

Role passwords are an operator step (admin connection, never the app role):
`FORGE_ANALYTICS_ADMIN_URL=… FORGE_ANALYTICS_ROLE_PASSWORD=… FORGE_ROLLUP_ROLE_PASSWORD=… forge-analytics set-role-passwords`.

## Commands

The host needs no Python: everything runs in the official uv image (or install
[uv](https://docs.astral.sh/uv/) and drop the `docker run` prefix). From the repository root, in PowerShell:

```powershell
docker run --rm -v "${PWD}/apps/analytics:/app" -w /app -e UV_PROJECT_ENVIRONMENT=/tmp/venv -e FORGE_ANALYTICS_TEST_ADMIN_URL=postgresql://postgres:postgres@host.docker.internal:54322/postgres ghcr.io/astral-sh/uv:0.9-python3.13-bookworm-slim uv run --frozen pytest
```

On the local Supabase network instead of the host port: `--network supabase_network_forge` and
`FORGE_ANALYTICS_TEST_ADMIN_URL=postgresql://postgres:postgres@supabase_db_forge:5432/postgres`. The cost benchmark is
`uv run --frozen python benchmarks/measure_cost.py` (local only, rolled back).

- `uv sync --frozen` installs; `uv lock` after changing dependencies.
- `uv run --frozen pytest` runs the tests. Without `FORGE_ANALYTICS_TEST_ADMIN_URL` the database tests
  are skipped; with it (local Supabase only) they seed a branch inside a transaction and roll it back.
- `uv run --frozen ruff check src tests` and `uv run --frozen ruff format --check src tests` lint.
- `forge-analytics rollup [--branch ID] [--rebuild-from YYYY-MM-DD]` rolls up once; the first run per
  branch backfills every day with data.
- `forge-analytics schedule` rolls up every `FORGE_ANALYTICS_SCHEDULE_SECONDS` and, once a month,
  writes last month's workbooks to `$FORGE_ANALYTICS_REPORTS_DIR/monthly/<branch>/<YYYY-MM>.xlsx`.
- `forge-analytics export --month YYYY-MM [--branch ID]` writes those workbooks on demand.
- `forge-analytics run [--port 8090]` does both in one process: what `schedule` does and what `serve` does. The
  containers use it.
- `forge-analytics serve [--port 8090]` runs the HTTP service (one worker; it is I/O-light).

## Wiring into the backends

`GET /api/v1/insights/summary` uses this service when `FORGE_ANALYTICS_INSIGHTS=on` and
`FORGE_ANALYTICS_URL` / `FORGE_ANALYTICS_TOKEN` are set (`apps/web/src/server/platform/analytics.ts`).
The .NET API does the same with `Forge:Analytics:Insights`, `Url` and `Token` (`AnalyticsReports.cs` in the Reports module).
The response shape is unchanged; both fall back to their SQL on any non-200 answer or after 2 s.
The flag is off by default.

The Excel download of Accounts by month (`GET /api/v1/reports/monthly_accounts?format=xlsx`) is
`/v1/exports/summary.xlsx` passed on, in both backends (`Forge:Analytics:Url` / `Token` in .NET). It needs the address
and the token but not the flag, and has no SQL fallback: the report's JSON says `excelAvailable`, and the screen shows the
button only then. Production: [the runbook](../../docs/runbooks/analytics-production.md).
