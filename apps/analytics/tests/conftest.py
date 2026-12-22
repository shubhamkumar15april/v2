from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

import polars as pl
import pytest

from forge_analytics.config import Settings
from forge_analytics.db import DAILY_COLUMNS, HOURLY_COLUMNS, METHOD_COLUMNS, BranchInfo, RollupStatus

NOW = datetime(2026, 12, 21, 9, 0, tzinfo=UTC)
TOKEN = "t" * 40


def _daily_row(branch: str, day: date, **values: int) -> dict[str, object]:
    row: dict[str, object] = {c: 0 for c in DAILY_COLUMNS}
    row.update(branch_id=branch, day=day, **values)
    return row


class FakeRepository:
    """In-memory stand-in for PostgresRepository; counts reads so cache behaviour can be asserted."""

    def __init__(self) -> None:
        self.calls: dict[str, int] = {}
        self.rolled: dict[str, datetime] = {
            "br_a": NOW - timedelta(minutes=5),
            "br_b": NOW - timedelta(minutes=7),
        }
        self.info = {
            "br_a": BranchInfo("br_a", "Flagship", "Asia/Kolkata", "INR"),
            "br_b": BranchInfo("br_b", "=Downtown", "Asia/Kolkata", "INR"),
            "br_c": BranchInfo("br_c", "Dubai", "Asia/Dubai", "AED"),
        }
        self.rolled["br_c"] = NOW - timedelta(minutes=6)
        d = date(2026, 12, 1)
        self.daily_rows = [
            _daily_row(
                "br_a",
                d,
                gross_payments_minor=100_000,
                payments_count=2,
                refunds_minor=10_000,
                refunds_count=1,
                expenses_minor=5_000,
                check_ins=3,
                new_members=2,
                renewals=1,
                active_members=40,
                class_sessions=2,
                class_capacity=20,
                class_booked=15,
            ),
            _daily_row(
                "br_a",
                d + timedelta(days=1),
                gross_payments_minor=50_000,
                payments_count=1,
                expenses_minor=-1_000,
                active_members=42,
            ),
            _daily_row(
                "br_a",
                d + timedelta(days=40),
                gross_payments_minor=7_000,
                payments_count=1,
                check_ins=4,
                active_members=44,
                class_capacity=10,
                class_booked=10,
                class_sessions=1,
            ),
            _daily_row(
                "br_b", d, gross_payments_minor=30_000, payments_count=1, check_ins=1, active_members=9
            ),
            _daily_row("br_c", d, gross_payments_minor=999, payments_count=1, check_ins=2, active_members=3),
        ]
        self.method_rows = [
            {"branch_id": "br_a", "day": d, "method": "cash", "amount_minor": 60_000, "payments_count": 1},
            {"branch_id": "br_a", "day": d, "method": "=upi", "amount_minor": 40_000, "payments_count": 1},
            {
                "branch_id": "br_a",
                "day": d + timedelta(days=1),
                "method": "cash",
                "amount_minor": 50_000,
                "payments_count": 1,
            },
        ]
        self.hourly_rows = [
            {"branch_id": "br_a", "day": d, "hour": 6, "check_ins": 2},  # 2026-12-01 is a Tuesday
            {"branch_id": "br_a", "day": d, "hour": 18, "check_ins": 1},
            {"branch_id": "br_a", "day": d + timedelta(days=40), "hour": 6, "check_ins": 4},
        ]

    def _count(self, name: str) -> None:
        self.calls[name] = self.calls.get(name, 0) + 1

    def _filter(self, rows, schema, branches, start, end) -> pl.DataFrame:  # type: ignore[no-untyped-def]
        picked = [r for r in rows if r["branch_id"] in branches and start <= r["day"] <= end]
        return pl.DataFrame(picked, schema=schema) if picked else pl.DataFrame(schema=schema)

    def status(self, branches: tuple[str, ...]) -> RollupStatus:
        self._count("status")
        times = [self.rolled.get(b) for b in branches]
        if any(t is None for t in times):
            return RollupStatus(None, max((t for t in times if t), default=None))
        return RollupStatus(min(times), max(times))  # type: ignore[type-var]

    def branches(self, branches: tuple[str, ...]) -> list[BranchInfo]:
        self._count("branches")
        return [self.info[b] for b in branches if b in self.info]

    def daily(self, branches, start, end) -> pl.DataFrame:  # type: ignore[no-untyped-def]
        self._count("daily")
        return self._filter(self.daily_rows, DAILY_COLUMNS, branches, start, end)

    def payment_methods(self, branches, start, end) -> pl.DataFrame:  # type: ignore[no-untyped-def]
        self._count("payment_methods")
        return self._filter(self.method_rows, METHOD_COLUMNS, branches, start, end)

    def hourly_checkins(self, branches, start, end) -> pl.DataFrame:  # type: ignore[no-untyped-def]
        self._count("hourly_checkins")
        return self._filter(self.hourly_rows, HOURLY_COLUMNS, branches, start, end)


@pytest.fixture
def repo() -> FakeRepository:
    return FakeRepository()


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    base = Settings.from_env()
    return replace(
        base, service_token=TOKEN, reports_dir=tmp_path, cache_entries=64, max_staleness_seconds=3600
    )


def headers(role: str = "manager", branch: str = "br_a", branches: str | None = None) -> dict[str, str]:
    h = {"Authorization": f"Bearer {TOKEN}", "X-Forge-Role": role, "X-Forge-Branch": branch}
    if branches is not None:
        h["X-Forge-Branches"] = branches
    return h
