"""Excel workbook export of the rollups (xlsxwriter, write-only and streaming-friendly).

Text cells that start with a formula character are prefixed with a quote, like the BFF CSV export,
so a payment method or branch name can never run as a formula.
"""

from __future__ import annotations

import io
from datetime import date

import polars as pl
import xlsxwriter

from .analysis import breakdowns, monthly_trends
from .db import BranchInfo

_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")


def _safe(value: object) -> object:
    if isinstance(value, str) and value.lstrip("\ufeff").lstrip().startswith(_FORMULA_START):
        return "'" + value
    return value


def _sheet(book: xlsxwriter.Workbook, name: str, headers: list[str], rows: list[list[object]]) -> None:
    sheet = book.add_worksheet(name)
    bold = book.add_format({"bold": True})
    day = book.add_format({"num_format": "yyyy-mm-dd"})
    for col, title in enumerate(headers):
        sheet.write_string(0, col, title, bold)
        sheet.set_column(col, col, max(12, len(title) + 2))
    for r, row in enumerate(rows, start=1):
        for c, value in enumerate(row):
            if isinstance(value, date):
                sheet.write_datetime(r, c, value, day)  # type: ignore[arg-type]
            elif value is None:
                sheet.write_blank(r, c, None)
            else:
                sheet.write(r, c, _safe(value))
    sheet.freeze_panes(1, 0)
    if rows:
        sheet.autofilter(0, 0, len(rows), len(headers) - 1)


def summary_workbook(
    branch: BranchInfo,
    start: date,
    end: date,
    daily: pl.DataFrame,
    methods: pl.DataFrame,
    hourly: pl.DataFrame,
    rolled_up_at: str,
) -> bytes:
    """Daily rollup, monthly trend and breakdown sheets for one branch and window."""
    buffer = io.BytesIO()
    book = xlsxwriter.Workbook(buffer, {"in_memory": True, "remove_timezone": True})
    _sheet(
        book,
        "About",
        ["Field", "Value"],
        [
            ["Branch", branch.name],
            ["Currency", branch.currency],
            ["Time zone", branch.time_zone],
            ["From", start],
            ["To", end],
            ["Rolled up at", rolled_up_at],
            ["Money", "Amounts are in minor units (e.g. paise, cents)."],
            ["Source", "Forge analytics rollups (analytics_daily and breakdown tables)."],
        ],
    )
    columns = [c for c in daily.columns if c != "branch_id"]
    _sheet(book, "Daily", columns, [list(r) for r in daily.select(columns).iter_rows()])
    trend = monthly_trends(daily)
    trend_cols = list(trend[0].keys()) if trend else ["month"]
    _sheet(book, "Monthly", trend_cols, [[row[c] for c in trend_cols] for row in trend])
    parts = breakdowns(methods, hourly)
    pay = parts["paymentMethods"]
    _sheet(
        book,
        "Payment methods",
        ["method", "amountMinor", "paymentsCount", "share"],
        [[p["method"], p["amountMinor"], p["paymentsCount"], p["share"]] for p in pay],  # type: ignore[index, union-attr]
    )
    heat = parts["checkInsByWeekdayHour"]
    _sheet(
        book,
        "Check-ins by hour",
        ["weekday (1=Mon)", "hour", "count"],
        [[h["weekday"], h["hour"], h["count"]] for h in heat],  # type: ignore[index, union-attr]
    )
    book.close()
    return buffer.getvalue()
