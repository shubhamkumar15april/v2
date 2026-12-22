"""Rollup against the real schema on local Supabase, inside one transaction that is rolled back.

Set FORGE_ANALYTICS_TEST_ADMIN_URL (e.g. postgresql://postgres:postgres@127.0.0.1:54322/postgres).
Nothing is left behind: the fixture rolls back. The rollup itself runs as `forge_rollup` and the
reads as `forge_analytics`, so the grants in the migration are exercised too.
"""

from __future__ import annotations

import os
import uuid
from datetime import date, timedelta

import psycopg
import pytest
from psycopg import errors

from forge_analytics import analysis
from forge_analytics.db import PostgresRepository
from forge_analytics.rollup import rollup_branch

ADMIN = os.environ.get("FORGE_ANALYTICS_TEST_ADMIN_URL", "").strip()
pytestmark = [
    pytest.mark.database,
    pytest.mark.skipif(not ADMIN, reason="FORGE_ANALYTICS_TEST_ADMIN_URL is not set"),
]
TZ = "Asia/Kolkata"
OVERLAP = timedelta(minutes=15)


class ConnRepository(PostgresRepository):
    """PostgresRepository reading through the test transaction."""

    def __init__(self, conn: psycopg.Connection) -> None:
        self._conn = conn

    def _rows(self, sql, params):  # type: ignore[no-untyped-def,override]
        return self._conn.execute(sql, params).fetchall()


@pytest.fixture
def conn():
    connection = psycopg.connect(ADMIN)
    try:
        # Test data skips FK triggers (plans, users...) — it only needs the columns the rollup reads.
        connection.execute("SET LOCAL session_replication_role = replica")
        # Supabase's postgres is not a superuser: let it SET ROLE to the analytics roles (rolled back too).
        connection.execute("GRANT forge_rollup, forge_analytics TO CURRENT_USER")
        yield connection
    finally:
        connection.rollback()
        connection.close()


def _id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:20]}"


def seed(conn: psycopg.Connection) -> dict[str, object]:
    branch = _id("br_test")
    today: date = conn.execute("SELECT (now() AT TIME ZONE %s)::date", (TZ,)).fetchone()[0]

    def local(day: date, hhmm: str) -> str:
        return f"{day.isoformat()} {hhmm}:00"

    x = conn.execute
    x(
        "INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,"
        "is_default,version,created_at) VALUES (%s,'Analytics test',%s,'INR','+91',4,false,1,now())",
        (branch, TZ),
    )
    x(
        "INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) "
        "VALUES (%s,'policies','{\"graceDays\":3}',1,'u_test',now())",
        (branch,),
    )
    members = {}
    for key, status, created_days_ago in (
        ("m1", "active", 0),
        ("m2", "active", 10),
        ("m3", "anonymized", 30),
        ("m4", "active", 15),
    ):
        members[key] = _id("mem")
        x(
            "INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,allow_duplicate_phone,status,"
            "version,created_at) VALUES (%s,%s,%s,'A','B',false,%s,1,now() - make_interval(days => %s))",
            (members[key], branch, members[key][-8:], status, created_days_ago),
        )

    def membership(member: str, start: date, end: date, status: str, previous: str | None = None) -> str:
        mid = _id("ms")
        x(
            "INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,previous_membership_id,start_date,"
            "end_date,status,price_minor,currency,created_by,created_at) "
            "VALUES (%s,%s,%s,'pv_test',%s,%s,%s,%s,1000,'INR','u_test',now())",
            (mid, branch, member, previous, start, end, status),
        )
        return mid

    membership(members["m1"], today - timedelta(days=5), today + timedelta(days=25), "active")
    s2 = membership(
        members["m2"], today - timedelta(days=40), today - timedelta(days=2), "active"
    )  # in grace
    membership(members["m2"], today + timedelta(days=1), today + timedelta(days=31), "scheduled", previous=s2)
    membership(members["m4"], today - timedelta(days=30), today, "active")  # ends today
    membership(members["m3"], today - timedelta(days=5), today + timedelta(days=5), "active")  # anonymized

    def payment(amount: int, method: str, received_local: str, member: str = members["m1"]) -> str:
        pid = _id("pay")
        x(
            "INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,"
            "recorded_by,created_at) VALUES (%s,%s,%s,%s,'INR',%s,(%s::timestamp AT TIME ZONE %s),'u_test',now())",
            (pid, branch, member, amount, method, received_local, TZ),
        )
        return pid

    p1 = payment(50_000, "cash", local(today, "10:00"))
    payment(500, "upi", local(today, "00:10"))
    payment(1_000, "cash", local(today - timedelta(days=1), "23:30"))
    payment(7_000, "card", local(today - timedelta(days=20), "12:00"))  # backdated
    x(
        "INSERT INTO forge.refunds (id,branch_id,payment_id,amount_minor,reason,approved_by,created_by,created_at) "
        "VALUES (%s,%s,%s,2000,'test','u_test','u_test',now())",
        (_id("ref"), branch, p1),
    )
    for amount, day in ((3_000, today), (4_000, today - timedelta(days=20)), (-1_000, today)):
        x(
            "INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,"
            "created_at) VALUES (%s,%s,'rent',%s,'INR',%s,'s','u_test',now())",
            (_id("exp"), branch, amount, day),
        )
    for day, hhmm in (
        (today, "06:15"),
        (today, "06:45"),
        (today, "18:00"),
        (today - timedelta(days=1), "07:00"),
    ):
        x(
            "INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at) "
            "VALUES (%s,%s,%s,(%s::timestamp AT TIME ZONE %s),%s,'desk','u_test',now())",
            (_id("att"), branch, members["m1"], local(day, hhmm), TZ, day),
        )
    for status, capacity in (("scheduled", 10), ("cancelled", 50)):
        cid = _id("cls")
        x(
            "INSERT INTO forge.classes (id,branch_id,name,starts_at,ends_at,capacity,status,version,created_by,"
            "created_at) VALUES (%s,%s,'HIIT',(%s::timestamp AT TIME ZONE %s),"
            "(%s::timestamp AT TIME ZONE %s) + interval '1 hour',%s,%s,1,'u_test',now())",
            (cid, branch, local(today, "07:00"), TZ, local(today, "07:00"), TZ, capacity, status),
        )
        for booking in ("booked", "booked", "booked", "waitlisted", "cancelled"):
            x(
                "INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at) "
                "VALUES (%s,%s,%s,%s,%s,false,'u_test',now())",
                (_id("bk"), branch, cid, _id("mem"), booking),  # one booking per member
            )
    return {"branch": branch, "today": today, "members": members}


def run(conn: psycopg.Connection, branch: str, **kw):  # type: ignore[no-untyped-def]
    conn.execute("SET LOCAL ROLE forge_rollup")
    try:
        return rollup_branch(conn, branch, lookback_days=2, overlap=OVERLAP, **kw)
    finally:
        conn.execute("RESET ROLE")


def daily(conn: psycopg.Connection, branch: str, day: date) -> dict[str, object]:
    cur = conn.execute("SELECT * FROM forge.analytics_daily WHERE branch_id=%s AND day=%s", (branch, day))
    names = [c.name for c in cur.description]
    row = cur.fetchone()
    assert row is not None, f"no rollup row for {day}"
    return dict(zip(names, row, strict=True))


def test_first_run_backfills_every_day_with_data(conn):
    s = seed(conn)
    branch, today = s["branch"], s["today"]
    result = run(conn, branch)
    assert not result.skipped
    assert result.first_day == today - timedelta(days=30)  # anonymized member's creation day
    t = daily(conn, branch, today)
    assert t["gross_payments_minor"] == 50_500 and t["payments_count"] == 2
    assert (t["refunds_minor"], t["refunds_count"]) == (2_000, 1)
    assert t["expenses_minor"] == 2_000
    assert t["check_ins"] == 3
    assert t["new_members"] == 1
    assert t["renewals"] == 1
    assert t["active_members"] == 3  # m1, m2 (in grace), m4 (ends today); anonymized m3 excluded
    assert t["expiring_memberships"] == 1
    assert (t["class_sessions"], t["class_capacity"], t["class_booked"], t["class_waitlisted"]) == (
        1,
        10,
        3,
        1,
    )
    y = daily(conn, branch, today - timedelta(days=1))
    assert (y["gross_payments_minor"], y["check_ins"]) == (1_000, 1)  # 23:30 local stays on its local day
    back = daily(conn, branch, today - timedelta(days=20))
    assert (back["gross_payments_minor"], back["expenses_minor"]) == (7_000, 4_000)

    methods = conn.execute(
        "SELECT method, amount_minor, payments_count FROM forge.analytics_daily_payment_methods "
        "WHERE branch_id=%s AND day=%s ORDER BY method",
        (branch, today),
    ).fetchall()
    assert methods == [("cash", 50_000, 1), ("upi", 500, 1)]
    hours = conn.execute(
        "SELECT hour, check_ins FROM forge.analytics_hourly_checkins WHERE branch_id=%s AND day=%s ORDER BY hour",
        (branch, today),
    ).fetchall()
    assert hours == [(6, 2), (18, 1)]


def test_rollup_totals_match_the_bff_insights_sql(conn):
    s = seed(conn)
    branch, today = s["branch"], s["today"]
    run(conn, branch)
    start = today - timedelta(days=29)
    # The BFF /insights/summary queries (apps/web/src/server/features/reports.ts), verbatim in effect.
    gross, refunds = conn.execute(
        "SELECT coalesce((SELECT sum(amount_minor) FROM forge.payments WHERE branch_id=$1 AND received_at >= "
        "($2::timestamp AT TIME ZONE $4) AND received_at < (($3::date+1)::timestamp AT TIME ZONE $4)),0)::float8,"
        "coalesce((SELECT sum(amount_minor) FROM forge.refunds WHERE branch_id=$1 AND created_at >= "
        "($2::timestamp AT TIME ZONE $4) AND created_at < (($3::date+1)::timestamp AT TIME ZONE $4)),0)::float8".replace(
            "$1", "%(b)s"
        )
        .replace("$2", "%(f)s")
        .replace("$3", "%(t)s")
        .replace("$4", "%(z)s"),
        {"b": branch, "f": start, "t": today, "z": TZ},
    ).fetchone()
    series = conn.execute(
        "SELECT gym_day, count(*)::int FROM forge.attendance WHERE branch_id=%s AND gym_day BETWEEN %s AND %s "
        "GROUP BY gym_day ORDER BY gym_day",
        (branch, start, today),
    ).fetchall()
    expenses = conn.execute(
        "SELECT coalesce(sum(amount_minor),0)::float8 FROM forge.expenses WHERE branch_id=%s "
        "AND expense_date BETWEEN %s AND %s",
        (branch, start, today),
    ).fetchone()[0]

    conn.execute("SET LOCAL ROLE forge_analytics")
    totals = analysis.daily_totals(ConnRepository(conn).daily((branch,), start, today))
    conn.execute("RESET ROLE")
    assert totals == {
        "grossPaymentsMinor": int(gross),
        "refundsMinor": int(refunds),
        "netExpensesMinor": int(expenses),
        "checkInsCount": sum(n for _, n in series),
        "attendanceSeries": [{"day": d.isoformat(), "count": n} for d, n in series],
    }


def test_incremental_run_picks_up_backdated_rows_and_keeps_closed_snapshots(conn):
    s = seed(conn)
    branch, today = s["branch"], s["today"]
    run(conn, branch)
    old = today - timedelta(days=20)
    conn.execute(
        "UPDATE forge.analytics_daily SET active_members = 99 WHERE branch_id=%s AND day=%s", (branch, old)
    )
    far = today - timedelta(days=50)
    conn.execute(
        "INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,"
        "created_at) VALUES (%s,%s,%s,900,'INR','cash',(%s::timestamp AT TIME ZONE %s),'u_test',now())",
        (_id("pay"), branch, s["members"]["m1"], f"{far} 09:00:00", TZ),
    )
    second = run(conn, branch)
    # The window (today-2..today) plus the backdated days found through created_at.
    assert second.first_day == far
    assert daily(conn, branch, far)["gross_payments_minor"] == 900
    kept = daily(conn, branch, old)
    assert kept["gross_payments_minor"] == 7_000
    assert kept["active_members"] == 99  # closed day: snapshot not rewritten


def test_roles_cannot_reach_beyond_their_grants(conn):
    s = seed(conn)
    run(conn, s["branch"])
    probes = [
        ("forge_analytics", "SELECT 1 FROM forge.payments LIMIT 1"),
        ("forge_analytics", "SELECT first_name FROM forge.members LIMIT 1"),
        ("forge_analytics", "DELETE FROM forge.analytics_daily"),
        ("forge_rollup", "SELECT first_name FROM forge.members LIMIT 1"),
        ("forge_rollup", "SELECT phone FROM forge.members LIMIT 1"),
        ("forge_rollup", "SELECT external_reference FROM forge.payments LIMIT 1"),
        ("forge_rollup", "DELETE FROM forge.payments"),
    ]
    for role, statement in probes:
        with pytest.raises(errors.InsufficientPrivilege), conn.transaction():
            conn.execute(f"SET LOCAL ROLE {role}")
            conn.execute(statement)
    conn.execute("SET LOCAL ROLE forge_analytics")
    assert (
        conn.execute(
            "SELECT count(*) FROM forge.analytics_daily WHERE branch_id = %s", (s["branch"],)
        ).fetchone()[0]
        > 0
    )
    conn.execute("RESET ROLE")


def test_concurrent_run_for_the_same_branch_is_skipped(conn):
    s = seed(conn)
    conn.execute(
        "SELECT pg_advisory_xact_lock(hashtext('forge-analytics-rollup'), hashtext(%s))", (s["branch"],)
    )
    with psycopg.connect(ADMIN) as other:
        # The branch row is uncommitted in `conn`, but the lock is checked first.
        result = rollup_branch(other, s["branch"], lookback_days=2, overlap=OVERLAP)
        other.rollback()
    assert result.skipped
