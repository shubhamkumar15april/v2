# Analytics: daily rollups and the Python service

Decision: [ADR 0009](../adr/0009-python-analytics.md). Code and folder map: [`apps/analytics/README.md`](../../apps/analytics/README.md). Open definitions: `docs/audit/FINDINGS.md`, "Analytics rollups and Python service".

## Shape

```
ledgers (payments, refunds, expenses, attendance, members, memberships, classes, bookings)
   │  rollup loop              (forge_rollup role; every 15 min; only dirty days; plain SQL, no functions)
   ▼
analytics_daily · analytics_daily_payment_methods · analytics_hourly_checkins · analytics_rollup_state
   │  HTTP service             (forge_analytics role; read-only; ≤ 366 rows per branch-year)
   ▼
polars / DuckDB in-process → JSON (cached per rollup version) · xlsx (cached on disk)
   │  bearer token + X-Forge-Role / X-Forge-Branch, internal network only, no CORS
   ▼
BFF and .NET /api/v1/insights/summary and /api/v1/reports/monthly_accounts  (FORGE_ANALYTICS_INSIGHTS=on, Forge:Analytics:Insights=on; any failure → the existing SQL)
BFF and .NET /api/v1/reports/monthly_accounts?format=xlsx           (address and token set; no SQL version, so no button without it)
```

The loop and the service are one process, `forge-analytics run`, in one container. The two still use their own database logins.

## Tables (migration `20261221090000_analytics_rollups.sql`)

| Table | Key | Holds |
| --- | --- | --- |
| `analytics_daily` | `(branch_id, day)` | Gross payments and count, refunds and count, expenses, check-ins, new members, renewals, active members, expiring memberships, class sessions, capacity, booked, waitlisted |
| `analytics_daily_payment_methods` | `(branch_id, day, method)` | Amount and count per payment method |
| `analytics_hourly_checkins` | `(branch_id, day, hour)` | Check-ins per local hour |
| `analytics_rollup_state` | `branch_id` | Watermark, last run time, duration and days recomputed |

`day` is the branch's local gym day (`branches.time_zone`), the same rule the BFF uses: payments by `received_at`, refunds, members and renewals by `created_at`, expenses by `expense_date`, check-ins by `gym_day`, and classes by `starts_at`.

Indexes:

- BRIN `(created_at)` on `payments` and `attendance`, both append-only for the app role, with `autosummarize`.
- A partial `(branch_id, created_at) WHERE previous_membership_id IS NOT NULL` on `memberships`, for renewals.

## Roles

- `forge_rollup` has column-level `SELECT` on exactly the source columns it aggregates, plus write access on the four rollup tables.
- `forge_analytics` has `SELECT` on the rollup tables and on `branches(id, name, time_zone, currency, financial_year_start_month)` only. It cannot read a member's name, a phone number or a ledger row. Its connections are `default_transaction_read_only` with `statement_timeout = 5s`.
- Both roles are created with `LOGIN` and no password. `forge-analytics set-role-passwords` (admin URI) sets the passwords.

The database tests check these privileges.

## Incremental rollup

Each branch runs in its own transaction, under `pg_try_advisory_xact_lock`, so a concurrent run skips the branch instead of waiting.

1. **Dirty days**:
   - today and the two days before it (the look-back);
   - every day since the previous watermark minus a 15-minute overlap;
   - the days of backdated payments, expenses and check-ins whose rows were *created* since then, found through the BRIN indexes.

   The first run backfills every day that has data.

2. **Upsert** of `analytics_daily` for those days. Each source is read with a per-day `LATERAL` range scan on its existing `(branch_id, <time>)` index, so a run reads only the dirty days' rows however long the history is. The method and hourly rows for those days are deleted and re-inserted.
3. **Snapshots**: active members (the `member_access_status` rule, including `graceDays`) and memberships ending that day are written only for days inside the look-back, or during a backfill. Later runs keep a past day's snapshot.
4. The watermark moves to the transaction start, so rows committed during a run are seen by the next one.

## Measured cost

`apps/analytics/benchmarks/measure_cost.py` runs against local Supabase in one transaction that is rolled back. It seeds 3 branches × 730 days, in time order as production would write them:

| Table | Rows |
| --- | --- |
| payments | 131,400 |
| attendance | 1,095,001 |
| memberships (with renewal chains) | 101,533 |
| bookings | 315,360 |
| members | 12,004 |
| expenses | 6,572 |
| refunds | 4,380 |

**Counting.** "Rows read" is every row a scan node touched: rows returned plus rows removed by filter or recheck, times loops. "Buffers" is shared buffers hit plus read. "ms" is the planning and execution time of `EXPLAIN (ANALYZE, BUFFERS)`, median of 7 runs.

**Equivalence.** The same results came back on both paths for every window (`parity: true`).

### Insights summary, per request (one branch)

| Window | Before (BFF SQL on the ledgers): rows read | buffers | ms | After (rollups): rows read | buffers | ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 30 days | 16,862 | 742 | 15.3 | 31 | 10 | 0.29 |
| 90 days | 50,763 | 2,211 | 35.7 | 91 | 13 | 0.33 |
| 365 days | 228,048 | 9,835 | 113.2 | 366 | 20 | 0.49 |

- **Before** is the three queries of `insights()` in `reports.ts`: payments + refunds, the attendance series and the expenses sum. The attendance series dominates; 365 days touch about 77 MB of pages.
- **After** is the status lookup plus the `analytics_daily` range, both primary-key index scans.
- **Python**: fetching the rows and computing in polars took 11–16 ms per request, outside the database. Repeat views within a rollup version are served from the in-process cache and cost the database nothing.

### Rollup, per branch

| Run | Rows read | Buffers | Time |
| --- | ---: | ---: | ---: |
| Backfill, first run, 731 days | full history once | | 5.9–8.1 s |
| Incremental run: today + 2 look-back days + 1 backdated day | ~60,000 (the two parts below, plus ~2,200 for method and hourly rows) | ~1,300 | 91–99 ms (first run 193 ms, cold) |
| Of which, the daily upsert | 18,970 | 749 | 64 ms |
| Of which, dirty-day detection (BRIN) | 39,080 | 543 | 9.8 ms |
| Daily upsert, before the LATERAL rewrite (for reference) | 205,224 | 41,091 | 284 ms |

The rollup timings were taken while a web build ran on the same machine, so read them as upper bounds. Rows and buffers do not depend on load.

The dirty-day detection reads two lossy BRIN block ranges, about 20,000 rows each, instead of 1.2 million rows. Its plan:

```
Bitmap Heap Scan on payments    rows touched 13,771
  Bitmap Index Scan on "BX_payments_created_at"
Seq Scan on expenses            rows touched 6,572   (small table; no index needed)
Bitmap Heap Scan on attendance  rows touched 18,737
  Bitmap Index Scan on "BX_attendance_created_at"
```

The upsert's renewal read uses the new partial index: `Bitmap Index Scan on "IX_memberships_branch_id_created_at_renewal"`, 180 rows for 4 days. Before the index it was a `Seq Scan on memberships` of 101,533 rows.

### Storage

| Object | Size |
| --- | ---: |
| `BX_payments_created_at` | 24 kB |
| `BX_attendance_created_at` | 24 kB |
| Existing B-tree `IX_attendance_branch_id_gym_day`, for comparison | 18 MB |
| Rollups for 3 branches × 2 years (2,193 daily rows) | ~274 kB |

### What it means for cost

- Per-request database cost becomes constant and tiny: under 1 ms and at most 20 buffers for any window. It no longer grows with the window, the history or the branch size. The SQL path grows linearly with both.
- The rollup costs about 0.1 s of database time per branch per run:

  | Schedule | Database time per branch per day | Comparable to |
  | --- | ---: | --- |
  | 15-minute default (96 runs) | ~9.6 s | ~600 30-day or ~85 365-day insights views a day on the SQL path |
  | Hourly (`FORGE_ANALYTICS_SCHEDULE_SECONDS=3600`; raise `FORGE_ANALYTICS_MAX_STALENESS_SECONDS` to e.g. 7200) | ~2.4 s | |

  A quiet branch with few report views is cheaper on the hourly schedule. The bigger gain is the reports the rollups make cheap: two-year monthly trends, method shares, the check-in heatmap and owner cross-branch totals. On the ledgers, each of those would scan the full history on every view.

- Python's resource use is fixed: one process, DuckDB at 1 thread and 256 MB, and compose limits of 384 MB and 0.5 CPU. It never pulls ledger rows.

## Operating it

- `docker compose -f infra/docker/compose.yaml --profile analytics up -d analytics` starts the service and its rollups. There is no published port; the web and API containers call `http://analytics:8090`.
- It reports to the same Grafana as the API and worker when `OTEL_EXPORTER_OTLP_ENDPOINT` is set ([observability](../../infra/observability/README.md)).
- Set the same long random `FORGE_ANALYTICS_TOKEN` on web, API and analytics (the service refuses to start without one). Set the role passwords once with `forge-analytics set-role-passwords`, then the two database URLs.
- Turn on with `FORGE_ANALYTICS_INSIGHTS=on` on web (`Forge__Analytics__Insights=on` on the API). To roll back, set it to `off`: the SQL path is unchanged.
- `forge-analytics rollup --branch <id> --rebuild-from YYYY-MM-DD` recomputes history, for example after a data import or a correction.
- Production on Cloudflare Workers reaches the service through a Cloudflare Tunnel with an access policy: [analytics-production.md](../runbooks/analytics-production.md) (prepared, not deployed). Keep the flag off there until that is done.
- **Excel.** Only Accounts by month has it. The workbook holds sums, never a name or a single payment, which is all this service may read (ADR 0009). The app checks that the answer is a workbook of at most 5 MB, and records the download in the audit log like a CSV (`report.exported`, `format: xlsx`).
- **The owner's comparison of branches** reads `analytics_daily` straight from the database when every branch's is under 90 minutes old ([all-branches-view.md](all-branches-view.md) §4). It does not go through this service.
