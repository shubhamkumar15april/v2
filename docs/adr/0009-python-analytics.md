# ADR 0009: Python analytics service over daily rollups

- **Status:** Accepted
- **Date:** 2026-12-21

## Context

ADR 0002 makes C# the only backend language. The owner then asked twice to "make use of python libraries for reporting, analysis and others" and to keep server and database cost low. Round 9 of the audit (`docs/audit/FINDINGS.md`, "Reporting cost and Python") warned that the naive version, pulling raw ledger rows into pandas on every request, costs more than the current SQL aggregates: more database I/O, more egress and a second runtime.

Report reads today scan the ledgers for every request. The insights summary reads every payment, refund, expense and check-in in the window, so its cost grows with branch size and window length. A 365-day request on a busy branch reads hundreds of thousands of rows (measurements in `docs/architecture/analytics.md`).

## Decision

Add a small Python service, `apps/analytics`, with one rule: **Python never scans the ledgers on a request.**

1. **The database does cheap, incremental work only.** New tables (`analytics_daily`, `analytics_daily_payment_methods`, `analytics_hourly_checkins`, `analytics_rollup_state`; migration `20261221090000_analytics_rollups.sql`) hold one small row per branch and day. A scheduled job (`forge-analytics rollup`, every 15 minutes by default) recomputes only the days that changed: a two-day lookback window plus any backdated day found through new BRIN indexes on `created_at`. The rollup is plain SQL run from application code. There are no database functions, in line with ADR 0004.
2. **Python reads only the rollups** (a few hundred rows for a two-year window), as the new `forge_analytics` role. That role has `SELECT` on the rollup tables and five `branches` columns only, and its connections are read-only with a 5 s statement timeout. polars and DuckDB do the shaping in-process: totals, monthly trends, method shares, the check-in heatmap and owner cross-branch totals. xlsxwriter builds exports. Results are cached in memory, keyed on the rollup version, and xlsx files are cached on disk.
3. **The BFF stays the front door.** The service is internal: no published port, no CORS, bearer token, and branch and role passed by the BFF. The insights summary uses it only when `FORGE_ANALYTICS_INSIGHTS=on`. On any failure (timeout after 2 s, a stale or missing rollup answered with 503, a malformed body) the BFF falls back to the existing SQL, which stays the default.
4. **Scheduled jobs** (`forge-analytics schedule`) refresh the rollups and write the previous month's summary workbook per branch to a report volume.

## Consequences

- A second backend runtime (Python 3.13, uv-locked) with its own image (`infra/docker/Dockerfile.analytics`), tests and CI needs. It is limited to read-only analytics and reports: no writes to business tables, no request-path ledger access, and no business rules beyond aggregation.
- Report numbers can lag the ledgers by up to one schedule interval. Today's numbers stay correct after each run, because the lookback window always recomputes today. When freshness matters, the SQL path still answers.
- Snapshot metrics (active members, expiring memberships) are computed from current membership rows the first time a day is rolled up and are kept afterwards. History before the service started is reconstructed, not observed.
- The database pays one incremental rollup per branch per interval instead of a full window scan per report view. The cost table is in `docs/architecture/analytics.md`.
- Cloudflare Workers cannot reach a private Python service directly. Production use needs the service next to the API host (Cloudflare Tunnel, ADR 0006) or the .NET Reports module calling it. Until then the flag stays off in production.
- If the .NET Reports module flips first, it calls the same service with the same contract. The Python code does not change.

**Update (2026-12-25):** the .NET Reports module now does this, behind `Forge:Analytics:Insights`, with the same SQL fallback as the BFF. The service and the scheduled rollup run as one process (`forge-analytics run`) with their two database logins, so one container replaces two.
