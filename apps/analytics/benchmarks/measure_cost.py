"""Measure report query cost before (BFF SQL on the ledgers) and after (rollups), at realistic volume.

Everything happens in ONE transaction that is rolled back: nothing is left in the database.
Local Supabase only, as the admin role:

    FORGE_ANALYTICS_TEST_ADMIN_URL=postgresql://postgres:postgres@supabase_db_forge:5432/postgres \
        uv run --frozen python benchmarks/measure_cost.py

Seeds BRANCHES branches x DAYS days: members, memberships with renewals, payments, refunds, expenses,
check-ins and classes with bookings, inserted in time order (like production, so created_at follows
the physical order). Prints Markdown tables.
"""

from __future__ import annotations

import json
import os
import statistics
import sys
import time
from datetime import timedelta

import polars as pl
import psycopg

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))

from forge_analytics import analysis  # noqa: E402
from forge_analytics.db import DAILY_COLUMNS  # noqa: E402
from forge_analytics.rollup import DAILY_UPSERT, DIRTY_DAYS, rollup_branch  # noqa: E402

ADMIN = os.environ["FORGE_ANALYTICS_TEST_ADMIN_URL"]
TZ = "Asia/Kolkata"
BRANCHES = int(os.environ.get("BENCH_BRANCHES", "3"))
DAYS = int(os.environ.get("BENCH_DAYS", "730"))
MEMBERS = 4000  # per branch
PAYMENTS_PER_DAY = 60
CHECKINS_PER_DAY = 500
CLASSES_PER_DAY = 8
RUNS = 7

SEED = """
INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
SELECT 'br_bench_'||b, 'Bench '||b, %(tz)s, 'INR', '+91', 4, false, 1, now() FROM generate_series(1,%(branches)s) b;

INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,allow_duplicate_phone,status,version,created_at)
SELECT 'mem_'||b||'_'||i, 'br_bench_'||b, 'B'||b||'-'||i, 'F', 'L', false, 'active', 1,
  now() - make_interval(days => %(days)s) + (i::float / %(members)s) * make_interval(days => %(days)s)
FROM generate_series(1,%(members)s) i, generate_series(1,%(branches)s) b ORDER BY 9;

-- Back-to-back 90-day memberships per member; each after the first renews the previous one.
INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,previous_membership_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
SELECT 'ms_'||b||'_'||i||'_'||k, 'br_bench_'||b, 'mem_'||b||'_'||i, 'pv', CASE WHEN k>0 THEN 'ms_'||b||'_'||i||'_'||(k-1) END,
  s, s + 89, CASE WHEN s + 89 < today THEN 'expired' WHEN s > today THEN 'scheduled' ELSE 'active' END,
  250000, 'INR', 'u', (s::timestamp AT TIME ZONE %(tz)s)
FROM generate_series(1,%(branches)s) b, generate_series(1,%(members)s) i, generate_series(0,8) k,
  LATERAL (SELECT (now() AT TIME ZONE %(tz)s)::date AS today) t,
  LATERAL (SELECT t.today - %(days)s + (i %% 90) + 90*k AS s) x
WHERE s <= t.today + 30 ORDER BY 12;

INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
SELECT 'pay_'||b||'_'||n, 'br_bench_'||b, 'mem_'||b||'_'||(1 + n %% %(members)s), 50000 + (n %% 7)*25000, 'INR',
  (ARRAY['cash','upi','card','bank_transfer'])[1 + n %% 4], ts, 'u', ts + interval '3 seconds'
FROM generate_series(1,%(branches)s) b, generate_series(1, %(days)s * %(pay)s) n,
  LATERAL (SELECT now() - make_interval(days => %(days)s) + (n::float / %(pay)s) * interval '1 day' AS ts) x
ORDER BY ts;

INSERT INTO forge.refunds (id,branch_id,payment_id,amount_minor,reason,approved_by,created_by,created_at)
SELECT 'ref_'||b||'_'||n, 'br_bench_'||b, 'pay_'||b||'_'||(n*30), 10000, 'r', 'u', 'u',
  now() - make_interval(days => %(days)s) + (n::float / 2) * interval '1 day'
FROM generate_series(1,%(branches)s) b, generate_series(1, %(days)s * 2) n ORDER BY 8;

INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at)
SELECT 'exp_'||b||'_'||n, 'br_bench_'||b, 'ops', 20000, 'INR', (ts AT TIME ZONE %(tz)s)::date, 's', 'u', ts
FROM generate_series(1,%(branches)s) b, generate_series(1, %(days)s * 3) n,
  LATERAL (SELECT now() - make_interval(days => %(days)s) + (n::float / 3) * interval '1 day' AS ts) x
ORDER BY ts;

INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
SELECT 'att_'||b||'_'||n, 'br_bench_'||b, 'mem_'||b||'_'||(1 + n %% %(members)s), ts, (ts AT TIME ZONE %(tz)s)::date, 'desk', 'u', ts
FROM generate_series(1,%(branches)s) b, generate_series(1, %(days)s * %(att)s) n,
  LATERAL (SELECT now() - make_interval(days => %(days)s) + (n::float / %(att)s) * interval '1 day' AS ts) x
ORDER BY ts;

INSERT INTO forge.classes (id,branch_id,name,starts_at,ends_at,capacity,status,version,created_by,created_at)
SELECT 'cls_'||b||'_'||n, 'br_bench_'||b, 'HIIT', ts, ts + interval '1 hour', 20, 'scheduled', 1, 'u', ts - interval '7 days'
FROM generate_series(1,%(branches)s) b, generate_series(1, %(days)s * %(cls)s) n,
  LATERAL (SELECT now() - make_interval(days => %(days)s) + (n::float / %(cls)s) * interval '1 day' AS ts) x
ORDER BY ts;

INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at)
SELECT 'bk_'||b||'_'||n||'_'||j, 'br_bench_'||b, 'cls_'||b||'_'||n, 'mem_'||b||'_'||(1 + (n*20 + j) %% %(members)s),
  CASE WHEN j <= 15 THEN 'booked' WHEN j <= 17 THEN 'waitlisted' ELSE 'cancelled' END, false, 'u', now()
FROM generate_series(1,%(branches)s) b, generate_series(1, %(days)s * %(cls)s) n, generate_series(1,18) j;
"""

# The BFF /insights/summary queries (apps/web/src/server/features/reports.ts) with psycopg placeholders.
BEFORE = {
    "cash (payments + refunds)": """
  SELECT coalesce((SELECT sum(amount_minor) FROM forge.payments WHERE branch_id=%(b)s
    AND received_at >= (%(f)s::timestamp AT TIME ZONE %(z)s) AND received_at < ((%(t)s::date+1)::timestamp AT TIME ZONE %(z)s)),0)::float8 AS "grossPaymentsMinor",
    coalesce((SELECT sum(amount_minor) FROM forge.refunds WHERE branch_id=%(b)s
    AND created_at >= (%(f)s::timestamp AT TIME ZONE %(z)s) AND created_at < ((%(t)s::date+1)::timestamp AT TIME ZONE %(z)s)),0)::float8 AS "refundsMinor"
""",
    "attendance series": """
    SELECT gym_day AS day,count(*)::int AS count FROM forge.attendance WHERE branch_id=%(b)s AND gym_day BETWEEN %(f)s AND %(t)s
    GROUP BY gym_day ORDER BY gym_day
""",
    "expenses": "SELECT coalesce(sum(amount_minor),0)::float8 AS amount FROM forge.expenses WHERE branch_id=%(b)s AND expense_date BETWEEN %(f)s AND %(t)s",
}
AFTER = {
    "rollup status (PK)": "SELECT count(*), min(last_run_at), max(last_run_at) FROM forge.analytics_rollup_state WHERE branch_id = ANY(%(bs)s)",
    "daily rollup rows (PK range)": f"SELECT {', '.join(DAILY_COLUMNS)} FROM forge.analytics_daily WHERE branch_id = ANY(%(bs)s) AND day BETWEEN %(f)s AND %(t)s ORDER BY branch_id, day",
}
SCAN_NODES = {"Seq Scan", "Index Scan", "Index Only Scan", "Bitmap Heap Scan", "Bitmap Index Scan"}


def explain(cur: psycopg.Cursor, sql: str, params: dict) -> dict:
    plan = cur.execute(f"EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {sql}", params).fetchone()[0][0]
    rows_read = 0
    nodes: list[str] = []

    def walk(node: dict) -> None:
        nonlocal rows_read
        if node["Node Type"] in SCAN_NODES and node["Node Type"] != "Bitmap Index Scan":
            loops = node.get("Actual Loops", 1)
            rows_read += int(
                (
                    node.get("Actual Rows", 0)
                    + node.get("Rows Removed by Filter", 0)
                    + node.get("Rows Removed by Index Recheck", 0)
                )
                * loops
            )
        if node["Node Type"] in SCAN_NODES:
            loops = node.get("Actual Loops", 1)
            read = int(
                (
                    node.get("Actual Rows", 0)
                    + node.get("Rows Removed by Filter", 0)
                    + node.get("Rows Removed by Index Recheck", 0)
                )
                * loops
            )
            label = node.get("Index Name") or node.get("Relation Name", "")
            nodes.append(
                f"{node['Node Type']} {label} rows={read} ms={node.get('Actual Total Time', 0) * loops:.1f}"
            )
        for child in node.get("Plans", []):
            walk(child)

    walk(plan["Plan"])
    top = plan["Plan"]
    return {
        "ms": plan["Execution Time"] + plan["Planning Time"],
        "rows": rows_read,
        "buffers": top.get("Shared Hit Blocks", 0) + top.get("Shared Read Blocks", 0),
        "nodes": nodes,
    }


def measure(cur: psycopg.Cursor, queries: dict, params: dict) -> dict:
    out = {}
    for name, sql in queries.items():
        samples = [explain(cur, sql, params) for _ in range(RUNS)]
        best = samples[-1]
        out[name] = {**best, "ms": statistics.median(s["ms"] for s in samples)}
    return out


def main() -> None:
    conn = psycopg.connect(ADMIN)
    cur = conn.cursor()
    cur.execute("SET LOCAL session_replication_role = replica")
    cur.execute("GRANT forge_rollup, forge_analytics TO CURRENT_USER")
    cur.execute("SET LOCAL statement_timeout = 0")
    try:
        started = time.perf_counter()
        constants = {
            "branches": BRANCHES,
            "days": DAYS,
            "members": MEMBERS,
            "pay": PAYMENTS_PER_DAY,
            "att": CHECKINS_PER_DAY,
            "cls": CLASSES_PER_DAY,
        }
        seed = SEED
        for key, value in constants.items():  # integer constants inline; only the time zone is bound
            seed = seed.replace(f"%({key})s", str(int(value)))
        for statement in filter(str.strip, seed.split(";\n\n")):
            cur.execute(statement, {"tz": TZ})
        for index in ("payments", "attendance"):
            cur.execute(f"SELECT brin_summarize_new_values('forge.\"BX_{index}_created_at\"'::regclass)")
        cur.execute(
            "ANALYZE forge.members, forge.memberships, forge.payments, forge.refunds, forge.expenses, "
            "forge.attendance, forge.classes, forge.bookings"
        )
        seed_s = time.perf_counter() - started
        counts = cur.execute(
            "SELECT (SELECT count(*) FROM forge.payments), (SELECT count(*) FROM forge.attendance), "
            "(SELECT count(*) FROM forge.memberships), (SELECT count(*) FROM forge.bookings), "
            "(SELECT count(*) FROM forge.members), (SELECT count(*) FROM forge.expenses), "
            "(SELECT count(*) FROM forge.refunds)"
        ).fetchone()
        sizes = cur.execute(
            "SELECT relname, pg_relation_size(c.oid) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
            "WHERE n.nspname='forge' AND relname IN ('payments','attendance','BX_payments_created_at',"
            "'BX_attendance_created_at','IX_payments_branch_id_received_at','IX_attendance_branch_id_gym_day') ORDER BY 1"
        ).fetchall()
        branch = "br_bench_1"
        today = cur.execute("SELECT (now() AT TIME ZONE %s)::date", (TZ,)).fetchone()[0]

        # Rollup: first run (backfill) per branch, then a typical incremental run after 15 minutes of activity.
        cur.execute("SET LOCAL ROLE forge_rollup")
        backfill = []
        for b in range(1, BRANCHES + 1):
            t0 = time.perf_counter()
            run = rollup_branch(conn, f"br_bench_{b}", lookback_days=2, overlap=timedelta(minutes=15))
            backfill.append((run.days, (time.perf_counter() - t0) * 1000))
        cur.execute("RESET ROLE")
        # 15 minutes of a busy desk: ~1 payment and ~5 check-ins (+1 backdated payment) per branch.
        cur.execute(
            "INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at) "
            "SELECT 'pay_new_'||b||'_'||k, 'br_bench_'||b, 'mem_'||b||'_1', 50000, 'INR', 'cash', "
            "CASE WHEN k=1 THEN now() - interval '40 days' ELSE now() END, 'u', now() "
            "FROM generate_series(1,%s) b, generate_series(1,2) k",
            (BRANCHES,),
        )
        cur.execute(
            "INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at) "
            "SELECT 'att_new_'||b||'_'||k, 'br_bench_'||b, 'mem_'||b||'_2', now(), (now() AT TIME ZONE %s)::date, 'desk', 'u', now() "
            "FROM generate_series(1,%s) b, generate_series(1,5) k",
            (TZ, BRANCHES),
        )
        # The watermark is the transaction start (now()), so these rows count as "since the last run".
        cur.execute("SET LOCAL ROLE forge_rollup")
        incremental = []
        for b in range(1, BRANCHES + 1):
            t0 = time.perf_counter()
            run = rollup_branch(conn, f"br_bench_{b}", lookback_days=2, overlap=timedelta(minutes=15))
            incremental.append((run.days, (time.perf_counter() - t0) * 1000))
        dirty = explain(
            cur,
            DIRTY_DAYS,
            {
                "tz": TZ,
                "branch": branch,
                "today": today,
                "since": cur.execute("SELECT now() - interval '15 minutes'").fetchone()[0],
            },
        )
        # Where an incremental run spends its time: the daily upsert for the same 4 days.
        days4 = [today - timedelta(days=k) for k in (0, 1, 2, 40)]
        upsert = explain(
            cur,
            DAILY_UPSERT,
            {
                "branch": branch,
                "tz": TZ,
                "days": days4,
                "snapshot_from": today - timedelta(days=2),
                "now": cur.execute("SELECT now()").fetchone()[0],
            },
        )
        cur.execute("RESET ROLE")
        rollup_rows = cur.execute(
            "SELECT (SELECT count(*) FROM forge.analytics_daily WHERE branch_id LIKE 'br_bench_%%'), "
            "(SELECT pg_size_pretty(sum(pg_column_size(d.*))) FROM forge.analytics_daily d WHERE branch_id LIKE 'br_bench_%%')"
        ).fetchone()

        results = []
        for period, days_back in (("30d", 29), ("90d", 89), ("365d", 364)):
            start = today - timedelta(days=days_back)
            params = {"b": branch, "bs": [branch], "f": start, "t": today, "z": TZ}
            before = measure(cur, BEFORE, params)
            cur.execute("SET LOCAL ROLE forge_analytics")
            after = measure(cur, AFTER, params)
            # Python side: fetch + polars/DuckDB compute, end to end.
            samples = []
            for _ in range(RUNS):
                t0 = time.perf_counter()
                rows = cur.execute(AFTER["daily rollup rows (PK range)"], params).fetchall()
                analysis.daily_totals(pl.DataFrame(rows, schema=DAILY_COLUMNS, orient="row"))
                samples.append((time.perf_counter() - t0) * 1000)
            cur.execute("RESET ROLE")
            # Parity on the bench data.
            old = cur.execute(BEFORE["cash (payments + refunds)"], params).fetchone()
            cur.execute("SET LOCAL ROLE forge_analytics")
            new = analysis.daily_totals(
                pl.DataFrame(
                    cur.execute(AFTER["daily rollup rows (PK range)"], params).fetchall(),
                    schema=DAILY_COLUMNS,
                    orient="row",
                )
            )
            cur.execute("RESET ROLE")
            parity = int(old[0]) == new["grossPaymentsMinor"] and int(old[1]) == new["refundsMinor"]
            results.append(
                {
                    "period": period,
                    "before": before,
                    "after": after,
                    "python_ms": statistics.median(samples),
                    "parity": parity,
                }
            )

        print(
            json.dumps(
                {
                    "seed_seconds": round(seed_s, 1),
                    "counts": dict(
                        zip(
                            [
                                "payments",
                                "attendance",
                                "memberships",
                                "bookings",
                                "members",
                                "expenses",
                                "refunds",
                            ],
                            counts,
                            strict=True,
                        )
                    ),
                    "sizes": {name: size for name, size in sizes},
                    "backfill": backfill,
                    "incremental": incremental,
                    "dirty_days_query": dirty,
                    "incremental_upsert_plan": upsert,
                    "rollup_rows": rollup_rows,
                    "results": results,
                },
                default=str,
                indent=1,
            )
        )
    finally:
        conn.rollback()
        conn.close()


if __name__ == "__main__":
    main()
