from datetime import date

import polars as pl

from forge_analytics import analysis
from forge_analytics.db import DAILY_COLUMNS


def test_daily_totals_match_the_insights_fields(repo):
    frame = repo.daily(("br_a",), date(2026, 12, 1), date(2026, 12, 31))
    totals = analysis.daily_totals(frame)
    assert totals == {
        "grossPaymentsMinor": 150_000,
        "refundsMinor": 10_000,
        "netExpensesMinor": 4_000,
        "checkInsCount": 3,
        # Only days with check-ins, ordered, like the SQL path.
        "attendanceSeries": [{"day": "2026-12-01", "count": 3}],
    }


def test_daily_totals_of_an_empty_window_are_zero():
    totals = analysis.daily_totals(pl.DataFrame(schema=DAILY_COLUMNS))
    assert totals["grossPaymentsMinor"] == 0
    assert totals["attendanceSeries"] == []


def test_owner_totals_never_sum_across_currencies(repo):
    branches = ("br_a", "br_b", "br_c")
    result = analysis.owner_branch_totals(
        repo.daily(branches, date(2026, 12, 1), date(2026, 12, 31)), repo.branches(branches)
    )
    assert [b["branchId"] for b in result["branches"]] == ["br_b", "br_c", "br_a"]  # by name
    assert result["totalsByCurrency"] == [
        {
            "currency": "AED",
            "branchCount": 1,
            "grossPaymentsMinor": 999,
            "refundsMinor": 0,
            "netCashCollectedMinor": 999,
            "netExpensesMinor": 0,
            "checkInsCount": 2,
            "newMembers": 0,
            "renewals": 0,
        },
        {
            "currency": "INR",
            "branchCount": 2,
            "grossPaymentsMinor": 180_000,
            "refundsMinor": 10_000,
            "netCashCollectedMinor": 170_000,
            "netExpensesMinor": 4_000,
            "checkInsCount": 4,
            "newMembers": 2,
            "renewals": 1,
        },
    ]


def test_owner_totals_include_branches_with_no_rows(repo):
    result = analysis.owner_branch_totals(pl.DataFrame(schema=DAILY_COLUMNS), repo.branches(("br_a",)))
    assert result["branches"][0]["grossPaymentsMinor"] == 0


def test_monthly_trends_group_by_month_with_fill_rate(repo):
    window = (("br_a",), date(2026, 1, 1), date(2027, 1, 31))
    months = analysis.monthly_trends(repo.daily(*window), repo.payment_methods(*window))
    assert [m["month"] for m in months] == ["2026-12", "2027-01"]
    assert months[0]["paymentMethods"] == [
        {"method": "=upi", "amountMinor": 40_000},
        {"method": "cash", "amountMinor": 110_000},
    ]
    assert sum(m["amountMinor"] for m in months[0]["paymentMethods"]) == months[0]["grossPaymentsMinor"]
    assert months[1]["paymentMethods"] == []
    assert months[0]["netCashCollectedMinor"] == 140_000
    assert months[0]["averageActiveMembers"] == 41
    assert months[0]["classFillRate"] == 0.75
    assert months[1]["classFillRate"] == 1.0


def test_breakdowns_rank_methods_and_build_heatmap(repo):
    parts = analysis.breakdowns(
        repo.payment_methods(("br_a",), date(2026, 12, 1), date(2027, 1, 31)),
        repo.hourly_checkins(("br_a",), date(2026, 12, 1), date(2027, 1, 31)),
    )
    assert parts["paymentMethods"][0] == {
        "method": "cash",
        "amountMinor": 110_000,
        "paymentsCount": 2,
        "share": 0.7333,
    }
    # 2026-12-01 is a Tuesday (2); 2027-01-10 is a Sunday (7).
    assert parts["checkInsByWeekdayHour"] == [
        {"weekday": 2, "hour": 6, "count": 2},
        {"weekday": 2, "hour": 18, "count": 1},
        {"weekday": 7, "hour": 6, "count": 4},
    ]
