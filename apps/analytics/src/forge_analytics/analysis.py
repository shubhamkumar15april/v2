"""Report computations over rollup frames (polars), with DuckDB for the SQL-shaped analysis.

Inputs are the small rollup frames from `db.Repository` (one row per branch and day), so every
computation here is in-memory and cheap. Money stays in integer minor units; nothing sums across
currencies.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date

import duckdb
import polars as pl

from .db import BranchInfo


def _duck() -> duckdb.DuckDBPyConnection:
    # One small, single-threaded in-memory engine per computation: no state, no files, bounded memory.
    return duckdb.connect(config={"threads": 1, "memory_limit": "256MB"})


def _int(value: object) -> int:
    return int(value) if value is not None else 0  # type: ignore[call-overload]


def daily_totals(daily: pl.DataFrame) -> dict[str, object]:
    """Period totals and the attendance series, matching the BFF `/insights/summary` fields.

    The attendance series lists only days with check-ins, like the SQL path (GROUP BY gym_day).
    """
    sums = daily.select(
        pl.col("gross_payments_minor").sum(),
        pl.col("refunds_minor").sum(),
        pl.col("expenses_minor").sum(),
        pl.col("check_ins").sum(),
    ).row(0)
    series = daily.filter(pl.col("check_ins") > 0).group_by("day").agg(pl.col("check_ins").sum()).sort("day")
    return {
        "grossPaymentsMinor": _int(sums[0]),
        "refundsMinor": _int(sums[1]),
        "netExpensesMinor": _int(sums[2]),
        "checkInsCount": _int(sums[3]),
        "attendanceSeries": [{"day": d.isoformat(), "count": int(n)} for d, n in series.iter_rows()],
    }


def owner_branch_totals(daily: pl.DataFrame, branches: Iterable[BranchInfo]) -> dict[str, object]:
    """Per-branch totals plus totals per currency (branches in different currencies are never summed)."""
    info = pl.DataFrame(
        [(b.id, b.name, b.currency) for b in branches],
        schema={"branch_id": pl.String, "name": pl.String, "currency": pl.String},
        orient="row",
    )
    con = _duck()
    con.register("daily", daily.to_arrow())
    con.register("info", info.to_arrow())
    per_branch = con.sql(
        """
        SELECT i.branch_id, i.name, i.currency,
          coalesce(sum(d.gross_payments_minor), 0)::BIGINT AS gross,
          coalesce(sum(d.refunds_minor), 0)::BIGINT AS refunds,
          coalesce(sum(d.expenses_minor), 0)::BIGINT AS expenses,
          coalesce(sum(d.check_ins), 0)::BIGINT AS check_ins,
          coalesce(sum(d.new_members), 0)::BIGINT AS new_members,
          coalesce(sum(d.renewals), 0)::BIGINT AS renewals
        FROM info i LEFT JOIN daily d ON d.branch_id = i.branch_id
        GROUP BY ALL ORDER BY i.name, i.branch_id
        """
    ).pl()
    con.register("per_branch", per_branch.to_arrow())
    by_currency = con.sql(
        """
        SELECT currency, count(*)::BIGINT AS branches, sum(gross)::BIGINT AS gross, sum(refunds)::BIGINT AS refunds,
          sum(expenses)::BIGINT AS expenses, sum(check_ins)::BIGINT AS check_ins,
          sum(new_members)::BIGINT AS new_members, sum(renewals)::BIGINT AS renewals
        FROM per_branch GROUP BY currency ORDER BY currency
        """
    ).pl()
    con.close()

    def money(row: dict[str, object]) -> dict[str, object]:
        gross, refunds = _int(row["gross"]), _int(row["refunds"])
        return {
            "grossPaymentsMinor": gross,
            "refundsMinor": refunds,
            "netCashCollectedMinor": gross - refunds,
            "netExpensesMinor": _int(row["expenses"]),
            "checkInsCount": _int(row["check_ins"]),
            "newMembers": _int(row["new_members"]),
            "renewals": _int(row["renewals"]),
        }

    return {
        "branches": [
            {"branchId": r["branch_id"], "name": r["name"], "currency": r["currency"], **money(r)}
            for r in per_branch.iter_rows(named=True)
        ],
        "totalsByCurrency": [
            {"currency": r["currency"], "branchCount": _int(r["branches"]), **money(r)}
            for r in by_currency.iter_rows(named=True)
        ],
    }


def monthly_trends(daily: pl.DataFrame, methods: pl.DataFrame) -> list[dict[str, object]]:
    """Month-by-month trend for one branch: cash (also by payment method), expenses, check-ins, members, class fill."""
    by_method: dict[str, list[dict[str, object]]] = {}
    split = (
        methods.group_by(pl.col("day").dt.strftime("%Y-%m").alias("month"), "method")
        .agg(pl.col("amount_minor").sum())
        .sort("month", "method")
    )
    for month, method, amount in split.iter_rows():
        by_method.setdefault(month, []).append({"method": method, "amountMinor": _int(amount)})
    con = _duck()
    con.register("daily", daily.to_arrow())
    frame = con.sql(
        """
        SELECT strftime(date_trunc('month', day), '%Y-%m') AS month,
          sum(gross_payments_minor)::BIGINT AS gross, sum(refunds_minor)::BIGINT AS refunds,
          sum(expenses_minor)::BIGINT AS expenses, sum(check_ins)::BIGINT AS check_ins,
          sum(new_members)::BIGINT AS new_members, sum(renewals)::BIGINT AS renewals,
          round(avg(active_members))::BIGINT AS avg_active,
          sum(class_capacity)::BIGINT AS capacity, sum(class_booked)::BIGINT AS booked
        FROM daily GROUP BY 1 ORDER BY 1
        """
    ).pl()
    con.close()
    return [
        {
            "month": r["month"],
            "grossPaymentsMinor": _int(r["gross"]),
            "paymentMethods": by_method.get(r["month"], []),
            "refundsMinor": _int(r["refunds"]),
            "netCashCollectedMinor": _int(r["gross"]) - _int(r["refunds"]),
            "netExpensesMinor": _int(r["expenses"]),
            "checkInsCount": _int(r["check_ins"]),
            "newMembers": _int(r["new_members"]),
            "renewals": _int(r["renewals"]),
            "averageActiveMembers": _int(r["avg_active"]),
            # Share of class seats booked; null when no classes ran.
            "classFillRate": round(_int(r["booked"]) / _int(r["capacity"]), 4)
            if _int(r["capacity"])
            else None,
        }
        for r in frame.iter_rows(named=True)
    ]


def breakdowns(methods: pl.DataFrame, hourly: pl.DataFrame) -> dict[str, object]:
    """Payments by method and a weekday x hour check-in heatmap (ISO weekday 1 = Monday)."""
    by_method = (
        methods.group_by("method")
        .agg(pl.col("amount_minor").sum(), pl.col("payments_count").sum())
        .sort(["amount_minor", "method"], descending=[True, False])
    )
    total = _int(by_method["amount_minor"].sum()) if by_method.height else 0
    con = _duck()
    con.register("hourly", hourly.to_arrow())
    heat = con.sql(
        """
        SELECT isodow(day)::INTEGER AS weekday, hour::INTEGER AS hour, sum(check_ins)::BIGINT AS check_ins
        FROM hourly GROUP BY 1, 2 ORDER BY 1, 2
        """
    ).pl()
    con.close()
    return {
        "paymentMethods": [
            {
                "method": m,
                "amountMinor": int(a),
                "paymentsCount": int(n),
                "share": round(int(a) / total, 4) if total else 0.0,
            }
            for m, a, n in by_method.iter_rows()
        ],
        "checkInsByWeekdayHour": [{"weekday": w, "hour": h, "count": int(n)} for w, h, n in heat.iter_rows()],
    }


def period_days(start: date, end: date) -> int:
    return (end - start).days + 1
