"""Read access to the rollup tables, as the read-only `forge_analytics` role.

Every query filters by `branch_id = ANY(...)` with the branch list from the caller's scope, and reads
only the small rollup tables (primary key `(branch_id, day)`), never the raw ledgers.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Protocol

import polars as pl
from psycopg_pool import ConnectionPool

DAILY_COLUMNS: dict[str, type[pl.DataType] | pl.DataType] = {
    "branch_id": pl.String,
    "day": pl.Date,
    "gross_payments_minor": pl.Int64,
    "payments_count": pl.Int64,
    "refunds_minor": pl.Int64,
    "refunds_count": pl.Int64,
    "expenses_minor": pl.Int64,
    "check_ins": pl.Int64,
    "new_members": pl.Int64,
    "renewals": pl.Int64,
    "active_members": pl.Int64,
    "expiring_memberships": pl.Int64,
    "class_sessions": pl.Int64,
    "class_capacity": pl.Int64,
    "class_booked": pl.Int64,
    "class_waitlisted": pl.Int64,
}
METHOD_COLUMNS: dict[str, type[pl.DataType] | pl.DataType] = {
    "branch_id": pl.String,
    "day": pl.Date,
    "method": pl.String,
    "amount_minor": pl.Int64,
    "payments_count": pl.Int64,
}
HOURLY_COLUMNS: dict[str, type[pl.DataType] | pl.DataType] = {
    "branch_id": pl.String,
    "day": pl.Date,
    "hour": pl.Int64,
    "check_ins": pl.Int64,
}


@dataclass(frozen=True, slots=True)
class BranchInfo:
    id: str
    name: str
    time_zone: str
    currency: str


@dataclass(frozen=True, slots=True)
class RollupStatus:
    """When the given branches were last rolled up. `oldest` is None if any branch never was."""

    oldest: datetime | None
    newest: datetime | None

    @property
    def version(self) -> str:
        # Cache key part: results only change when a rollup run lands.
        return f"{self.oldest.isoformat() if self.oldest else '-'}|{self.newest.isoformat() if self.newest else '-'}"


class Repository(Protocol):
    def status(self, branches: tuple[str, ...]) -> RollupStatus: ...
    def branches(self, branches: tuple[str, ...]) -> list[BranchInfo]: ...
    def daily(self, branches: tuple[str, ...], start: date, end: date) -> pl.DataFrame: ...
    def payment_methods(self, branches: tuple[str, ...], start: date, end: date) -> pl.DataFrame: ...
    def hourly_checkins(self, branches: tuple[str, ...], start: date, end: date) -> pl.DataFrame: ...


def read_pool(url: str, max_size: int) -> ConnectionPool:
    if not url:
        raise RuntimeError("FORGE_ANALYTICS_DATABASE_URL is not set.")
    return ConnectionPool(
        url,
        min_size=0,
        max_size=max_size,
        max_idle=300,
        open=True,
        kwargs={
            "autocommit": True,
            "application_name": "forge-analytics",
            # Belt and braces on top of the role's grants: nothing this pool runs may write or run long.
            "options": "-c default_transaction_read_only=on -c statement_timeout=5000",
        },
    )


class PostgresRepository:
    def __init__(self, pool: ConnectionPool) -> None:
        self._pool = pool

    def _rows(self, sql: str, params: tuple[object, ...]) -> list[tuple[object, ...]]:
        with self._pool.connection() as conn:
            return conn.execute(sql, params).fetchall()

    def status(self, branches: tuple[str, ...]) -> RollupStatus:
        rows = self._rows(
            "SELECT count(*), min(last_run_at), max(last_run_at) FROM forge.analytics_rollup_state "
            "WHERE branch_id = ANY(%s)",
            (list(branches),),
        )
        count, oldest, newest = rows[0]
        complete = count == len(set(branches))
        return RollupStatus(oldest=oldest if complete else None, newest=newest)  # type: ignore[arg-type]

    def branches(self, branches: tuple[str, ...]) -> list[BranchInfo]:
        rows = self._rows(
            "SELECT id, name, time_zone, currency FROM forge.branches WHERE id = ANY(%s) ORDER BY name, id",
            (list(branches),),
        )
        return [BranchInfo(*row) for row in rows]  # type: ignore[arg-type]

    def _frame(self, table: str, columns: dict, branches: tuple[str, ...], start: date, end: date):
        names = ", ".join(columns)
        order = ", ".join(c for c in ("branch_id", "day", "method", "hour") if c in columns)
        rows = self._rows(
            f"SELECT {names} FROM forge.{table} WHERE branch_id = ANY(%s) AND day BETWEEN %s AND %s "
            f"ORDER BY {order}",
            (list(branches), start, end),
        )
        return pl.DataFrame(rows, schema=columns, orient="row")

    def daily(self, branches: tuple[str, ...], start: date, end: date) -> pl.DataFrame:
        return self._frame("analytics_daily", DAILY_COLUMNS, branches, start, end)

    def payment_methods(self, branches: tuple[str, ...], start: date, end: date) -> pl.DataFrame:
        return self._frame("analytics_daily_payment_methods", METHOD_COLUMNS, branches, start, end)

    def hourly_checkins(self, branches: tuple[str, ...], start: date, end: date) -> pl.DataFrame:
        return self._frame("analytics_hourly_checkins", HOURLY_COLUMNS, branches, start, end)
