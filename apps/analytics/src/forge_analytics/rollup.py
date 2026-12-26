"""Incremental daily rollup, run as the `forge_rollup` role (no database functions, ADR 0004).

Per branch, in one transaction:
1. Work out the dirty gym days: the look-back window (today and `lookback_days` before it, plus every
   day since the previous run) and the days of backdated ledger rows created since the watermark
   (payments by `received_at`, expenses by `expense_date`, attendance by `gym_day`; payments and
   attendance found through BRIN indexes on `created_at`; the small expenses table is scanned). The
   first run backfills every day that has data.
2. Replace those days' rows with bounded `INSERT ... SELECT` statements. Each source is read through
   its existing `(branch_id, <day or time>)` index for those days only; the data never leaves Postgres.
3. Move the watermark to the transaction start.

Snapshot metrics (active members, memberships ending that day) describe the state when the day was
rolled up; they are only rewritten inside the look-back window (or during a backfill).
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import date, timedelta

import psycopg

_DAYS = """
d AS (
  SELECT day, (day::timestamp AT TIME ZONE %(tz)s) AS lo, ((day + 1)::timestamp AT TIME ZONE %(tz)s) AS hi
  FROM unnest(%(days)s::date[]) AS day
)"""

DAILY_UPSERT = f"""
WITH {_DAYS},
-- Each per-day read is a LATERAL range scan on an existing (branch_id, <time>) index, so a run reads
-- only the dirty days' rows however long the history is.
pay AS (
  SELECT d.day, x.amount, x.n FROM d CROSS JOIN LATERAL (
    SELECT sum(p.amount_minor) AS amount, count(*) AS n FROM forge.payments p
    WHERE p.branch_id = %(branch)s AND p.received_at >= d.lo AND p.received_at < d.hi) x),
ref AS (
  SELECT d.day, x.amount, x.n FROM d CROSS JOIN LATERAL (
    SELECT sum(r.amount_minor) AS amount, count(*) AS n FROM forge.refunds r
    WHERE r.branch_id = %(branch)s AND r.created_at >= d.lo AND r.created_at < d.hi) x),
exp AS (
  SELECT e.expense_date AS day, sum(e.amount_minor) AS amount
  FROM forge.expenses e WHERE e.branch_id = %(branch)s AND e.expense_date = ANY(%(days)s::date[])
  GROUP BY e.expense_date),
att AS (
  SELECT a.gym_day AS day, count(*) AS n
  FROM forge.attendance a WHERE a.branch_id = %(branch)s AND a.gym_day = ANY(%(days)s::date[])
  GROUP BY a.gym_day),
mem AS (
  SELECT d.day, x.n FROM d CROSS JOIN LATERAL (
    SELECT count(*) AS n FROM forge.members m
    WHERE m.branch_id = %(branch)s AND m.created_at >= d.lo AND m.created_at < d.hi) x),
ren AS (
  -- Uses the partial index "IX_memberships_branch_id_created_at_renewal".
  SELECT d.day, x.n FROM d CROSS JOIN LATERAL (
    SELECT count(*) AS n FROM forge.memberships s
    WHERE s.branch_id = %(branch)s AND s.previous_membership_id IS NOT NULL
      AND s.created_at >= d.lo AND s.created_at < d.hi) x),
grace AS (
  -- Same grace rule as forge.member_access_status (settings.policies.graceDays, default 0).
  SELECT greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st
    WHERE st.branch_id = %(branch)s AND st.key = 'policies'), 0), 0) AS days),
live AS MATERIALIZED (
  -- Active memberships that can count on a snapshot day, read once (not once per day).
  SELECT s.member_id, s.start_date, s.end_date, s.cancel_effective_date, m.status <> 'anonymized' AS counts
  FROM forge.memberships s CROSS JOIN grace g
  JOIN forge.members m ON m.id = s.member_id AND m.branch_id = %(branch)s
  WHERE s.branch_id = %(branch)s AND s.status = 'active' AND s.end_date + g.days >= %(snapshot_from)s),
act AS (
  SELECT d.day, count(DISTINCT l.member_id) AS n
  FROM d CROSS JOIN grace g JOIN live l ON l.counts AND l.start_date <= d.day AND l.end_date + g.days >= d.day
  WHERE d.day >= %(snapshot_from)s
  GROUP BY d.day),
ending AS (
  SELECT d.day, count(*) AS n
  FROM d JOIN live l ON l.cancel_effective_date IS NULL AND l.end_date = d.day
  WHERE d.day >= %(snapshot_from)s
  GROUP BY d.day),
cls AS (
  SELECT d.day, x.sessions, x.capacity, x.booked, x.waitlisted FROM d CROSS JOIN LATERAL (
    SELECT count(*) AS sessions, sum(c.capacity) AS capacity, sum(bk.booked) AS booked,
      sum(bk.waitlisted) AS waitlisted
    FROM forge.classes c CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE b.status IN ('booked','attended','no_show')) AS booked,
        count(*) FILTER (WHERE b.status = 'waitlisted') AS waitlisted
      FROM forge.bookings b WHERE b.branch_id = %(branch)s AND b.class_id = c.id) bk
    WHERE c.branch_id = %(branch)s AND c.status <> 'cancelled'
      AND c.starts_at >= d.lo AND c.starts_at < d.hi) x)
INSERT INTO forge.analytics_daily (branch_id, day, gross_payments_minor, payments_count, refunds_minor,
  refunds_count, expenses_minor, check_ins, new_members, renewals, active_members, expiring_memberships,
  class_sessions, class_capacity, class_booked, class_waitlisted, computed_at)
SELECT %(branch)s, d.day, coalesce(pay.amount, 0), coalesce(pay.n, 0), coalesce(ref.amount, 0),
  coalesce(ref.n, 0), coalesce(exp.amount, 0), coalesce(att.n, 0), coalesce(mem.n, 0), coalesce(ren.n, 0),
  coalesce(act.n, 0), coalesce(ending.n, 0), coalesce(cls.sessions, 0), coalesce(cls.capacity, 0),
  coalesce(cls.booked, 0), coalesce(cls.waitlisted, 0), %(now)s
FROM d LEFT JOIN pay USING (day) LEFT JOIN ref USING (day) LEFT JOIN exp USING (day)
  LEFT JOIN att USING (day) LEFT JOIN mem USING (day) LEFT JOIN ren USING (day)
  LEFT JOIN act USING (day) LEFT JOIN ending USING (day) LEFT JOIN cls USING (day)
ON CONFLICT (branch_id, day) DO UPDATE SET
  gross_payments_minor = EXCLUDED.gross_payments_minor, payments_count = EXCLUDED.payments_count,
  refunds_minor = EXCLUDED.refunds_minor, refunds_count = EXCLUDED.refunds_count,
  expenses_minor = EXCLUDED.expenses_minor, check_ins = EXCLUDED.check_ins,
  new_members = EXCLUDED.new_members, renewals = EXCLUDED.renewals,
  active_members = CASE WHEN EXCLUDED.day >= %(snapshot_from)s THEN EXCLUDED.active_members
    ELSE forge.analytics_daily.active_members END,
  expiring_memberships = CASE WHEN EXCLUDED.day >= %(snapshot_from)s THEN EXCLUDED.expiring_memberships
    ELSE forge.analytics_daily.expiring_memberships END,
  class_sessions = EXCLUDED.class_sessions, class_capacity = EXCLUDED.class_capacity,
  class_booked = EXCLUDED.class_booked, class_waitlisted = EXCLUDED.class_waitlisted,
  computed_at = EXCLUDED.computed_at
"""

METHODS_DELETE = (
    "DELETE FROM forge.analytics_daily_payment_methods WHERE branch_id = %(branch)s "
    "AND day = ANY(%(days)s::date[])"
)
METHODS_INSERT = f"""
WITH {_DAYS}
INSERT INTO forge.analytics_daily_payment_methods (branch_id, day, method, amount_minor, payments_count)
SELECT %(branch)s, d.day, x.method, x.amount, x.n FROM d CROSS JOIN LATERAL (
  SELECT p.method, sum(p.amount_minor) AS amount, count(*) AS n FROM forge.payments p
  WHERE p.branch_id = %(branch)s AND p.received_at >= d.lo AND p.received_at < d.hi GROUP BY p.method) x
"""

HOURLY_DELETE = (
    "DELETE FROM forge.analytics_hourly_checkins WHERE branch_id = %(branch)s AND day = ANY(%(days)s::date[])"
)
HOURLY_INSERT = """
INSERT INTO forge.analytics_hourly_checkins (branch_id, day, hour, check_ins)
SELECT %(branch)s, a.gym_day, extract(hour FROM a.checked_in_at AT TIME ZONE %(tz)s)::smallint, count(*)
FROM forge.attendance a WHERE a.branch_id = %(branch)s AND a.gym_day = ANY(%(days)s::date[])
GROUP BY a.gym_day, 3
"""

# Backdatable ledger rows that arrived since the watermark. The payments and attendance arms use the BRIN
# indexes on created_at; refunds, members and memberships are dated by created_at, so the window covers them.
DIRTY_DAYS = """
SELECT DISTINCT day FROM (
  SELECT (p.received_at AT TIME ZONE %(tz)s)::date AS day FROM forge.payments p
    WHERE p.created_at >= %(since)s AND p.branch_id = %(branch)s
  UNION ALL SELECT e.expense_date FROM forge.expenses e
    WHERE e.created_at >= %(since)s AND e.branch_id = %(branch)s
  UNION ALL SELECT a.gym_day FROM forge.attendance a
    WHERE a.created_at >= %(since)s AND a.branch_id = %(branch)s
) x WHERE day <= %(today)s
"""

# First run only: every day that has any data. Reads each source once.
BACKFILL_DAYS = """
SELECT DISTINCT day FROM (
  SELECT (p.received_at AT TIME ZONE %(tz)s)::date AS day FROM forge.payments p WHERE p.branch_id = %(branch)s
  UNION ALL SELECT (r.created_at AT TIME ZONE %(tz)s)::date FROM forge.refunds r WHERE r.branch_id = %(branch)s
  UNION ALL SELECT e.expense_date FROM forge.expenses e WHERE e.branch_id = %(branch)s
  UNION ALL SELECT a.gym_day FROM forge.attendance a WHERE a.branch_id = %(branch)s
  UNION ALL SELECT (m.created_at AT TIME ZONE %(tz)s)::date FROM forge.members m WHERE m.branch_id = %(branch)s
  UNION ALL SELECT (s.created_at AT TIME ZONE %(tz)s)::date FROM forge.memberships s
    WHERE s.branch_id = %(branch)s AND s.previous_membership_id IS NOT NULL
  UNION ALL SELECT (c.starts_at AT TIME ZONE %(tz)s)::date FROM forge.classes c WHERE c.branch_id = %(branch)s
) x WHERE day <= %(today)s
"""

STATE_UPSERT = """
INSERT INTO forge.analytics_rollup_state (branch_id, watermark, last_run_at, last_run_ms, last_days_recomputed)
VALUES (%(branch)s, %(now)s, clock_timestamp(), %(ms)s, %(count)s)
ON CONFLICT (branch_id) DO UPDATE SET watermark = EXCLUDED.watermark, last_run_at = EXCLUDED.last_run_at,
  last_run_ms = EXCLUDED.last_run_ms, last_days_recomputed = EXCLUDED.last_days_recomputed
"""


@dataclass(frozen=True, slots=True)
class BranchRun:
    branch_id: str
    days: int
    first_day: date | None
    last_day: date | None
    milliseconds: int
    skipped: bool = False


def _span(start: date, end: date) -> list[date]:
    return [start + timedelta(days=i) for i in range((end - start).days + 1)] if end >= start else []


def rollup_branch(
    conn: psycopg.Connection,
    branch_id: str,
    *,
    lookback_days: int,
    overlap: timedelta,
    rebuild_from: date | None = None,
) -> BranchRun:
    """Roll up one branch inside the caller's transaction (the caller commits or rolls back)."""
    started = time.perf_counter()
    cur = conn.cursor()
    locked = cur.execute(
        "SELECT pg_try_advisory_xact_lock(hashtext('forge-analytics-rollup'), hashtext(%s))", (branch_id,)
    ).fetchone()
    if not locked or not locked[0]:
        return BranchRun(branch_id, 0, None, None, 0, skipped=True)

    row = cur.execute(
        "SELECT b.time_zone, now(), (now() AT TIME ZONE b.time_zone)::date, s.watermark "
        "FROM forge.branches b LEFT JOIN forge.analytics_rollup_state s ON s.branch_id = b.id WHERE b.id = %s",
        (branch_id,),
    ).fetchone()
    if row is None:
        raise LookupError(f"Branch {branch_id} not found.")
    tz, now, today, watermark = row
    base = {"branch": branch_id, "tz": tz, "today": today}

    window_start = today - timedelta(days=lookback_days)
    days: set[date] = set()
    backfill = watermark is None or rebuild_from is not None
    if rebuild_from is not None:
        days.update(_span(rebuild_from, today))
    elif watermark is None:
        days.update(r[0] for r in cur.execute(BACKFILL_DAYS, base).fetchall())
    else:
        since = watermark - overlap
        # Every day since the last run is in the window, so a stalled job catches up on its own.
        since_day = cur.execute("SELECT (%s::timestamptz AT TIME ZONE %s)::date", (since, tz)).fetchone()
        window_start = min(window_start, since_day[0]) if since_day else window_start
        days.update(r[0] for r in cur.execute(DIRTY_DAYS, {**base, "since": since}).fetchall())
    days.update(_span(window_start, today))

    ordered = sorted(days)
    params = {
        **base,
        "days": ordered,
        "now": now,
        # During a backfill every day gets a snapshot (from current membership rows); afterwards only
        # the look-back window does, so closed days keep the value they had.
        "snapshot_from": ordered[0] if backfill and ordered else window_start,
    }
    if ordered:
        cur.execute(DAILY_UPSERT, params)
        cur.execute(METHODS_DELETE, params)
        cur.execute(METHODS_INSERT, params)
        cur.execute(HOURLY_DELETE, params)
        cur.execute(HOURLY_INSERT, params)
    ms = int((time.perf_counter() - started) * 1000)
    cur.execute(STATE_UPSERT, {"branch": branch_id, "now": now, "ms": ms, "count": len(ordered)})
    return BranchRun(
        branch_id,
        len(ordered),
        ordered[0] if ordered else None,
        ordered[-1] if ordered else None,
        ms,
    )


def rollup_all(
    url: str,
    *,
    lookback_days: int,
    overlap_minutes: int,
    branch_ids: list[str] | None = None,
    rebuild_from: date | None = None,
) -> list[BranchRun]:
    """One transaction per branch, so a failure in one branch never blocks the others."""
    if not url:
        raise RuntimeError("FORGE_ROLLUP_DATABASE_URL is not set.")
    runs: list[BranchRun] = []
    with psycopg.connect(
        url, autocommit=True, application_name="forge-analytics-rollup", options="-c statement_timeout=120000"
    ) as conn:
        ids = branch_ids or [
            r[0] for r in conn.execute("SELECT id FROM forge.branches ORDER BY id").fetchall()
        ]
        for branch_id in ids:
            with conn.transaction():
                runs.append(
                    rollup_branch(
                        conn,
                        branch_id,
                        lookback_days=lookback_days,
                        overlap=timedelta(minutes=overlap_minutes),
                        rebuild_from=rebuild_from,
                    )
                )
    return runs
