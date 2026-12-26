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

# The payment methods with a column of their own; anything else is "Other". Same columns as the Accounts by month report.
_ACCOUNT_METHODS = (
    ("cash", "Cash"),
    ("upi_manual", "UPI"),
    ("card_manual", "Card"),
    ("bank_transfer", "Bank transfer"),
    ("razorpay", "Online"),
)
_ZERO_DECIMALS = frozenset(
    [
        "BIF",
        "CLP",
        "DJF",
        "GNF",
        "ISK",
        "JPY",
        "KMF",
        "KRW",
        "PYG",
        "RWF",
        "UGX",
        "UYI",
        "VND",
        "VUV",
        "XAF",
        "XOF",
        "XPF",
    ]
)
_THREE_DECIMALS = frozenset(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"])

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


def _decimals(currency: str) -> int:
    return 0 if currency in _ZERO_DECIMALS else 3 if currency in _THREE_DECIMALS else 2


def _accounts_sheet(book: xlsxwriter.Workbook, currency: str, trend: list[dict[str, object]]) -> None:
    """Money per month in major units (rupees), ready for an accountant, with a totals row."""
    digits = _decimals(currency)
    titles = [
        "Month",
        *(t for _, t in _ACCOUNT_METHODS),
        "Other",
        "Received",
        "Refunds",
        "Expenses",
        "Balance",
    ]
    rows: list[list[int]] = []
    for month in trend:
        paid = {m["method"]: int(m["amountMinor"]) for m in month["paymentMethods"]}  # type: ignore[attr-defined]
        known = [paid.pop(method, 0) for method, _ in _ACCOUNT_METHODS]
        gross, refunds, spent = (
            int(month[k])  # type: ignore[call-overload]
            for k in ("grossPaymentsMinor", "refundsMinor", "netExpensesMinor")
        )
        rows.append([*known, gross - sum(known), gross, refunds, spent, gross - refunds - spent])
    sheet = book.add_worksheet("Accounts")
    number = "#,##0" + ("." + "0" * digits if digits else "")
    bold = book.add_format({"bold": True})
    money = book.add_format({"num_format": number})
    total = book.add_format({"num_format": number, "bold": True, "top": 1})
    for col, title in enumerate(titles):
        sheet.write_string(0, col, title if col == 0 else f"{title} ({currency})", bold)
        sheet.set_column(col, col, 18)
    for r, (month, row) in enumerate(zip(trend, rows, strict=True), start=1):
        sheet.write_string(r, 0, str(month["month"]))
        for c, value in enumerate(row, start=1):
            sheet.write_number(r, c, value / 10**digits, money)
    if rows:
        sheet.write_string(len(rows) + 1, 0, "Total", total)
        for c, column in enumerate(zip(*rows, strict=True), start=1):
            sheet.write_number(len(rows) + 1, c, sum(column) / 10**digits, total)
    sheet.freeze_panes(1, 1)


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
            [
                "Money",
                "The Accounts sheet is in full units (e.g. rupees); the others are in minor units (e.g. paise).",
            ],
            ["Source", "Forge analytics rollups (analytics_daily and breakdown tables)."],
        ],
    )
    trend = monthly_trends(daily, methods)
    _accounts_sheet(book, branch.currency, trend)
    columns = [c for c in daily.columns if c != "branch_id"]
    _sheet(book, "Daily", columns, [list(r) for r in daily.select(columns).iter_rows()])
    trend_cols = [c for c in trend[0] if c != "paymentMethods"] if trend else ["month"]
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
