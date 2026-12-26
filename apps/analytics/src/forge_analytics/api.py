"""HTTP service. Internal only: reached by the BFF/API on a private network, never by browsers.

There is no CORS middleware on purpose (one origin): browsers talk to `/api/v1`, and the BFF/API
calls this service server-to-server with the shared bearer token plus the caller's resolved scope.
Any non-200 answer makes the caller fall back to its own SQL path.
"""

# No `from __future__ import annotations`: FastAPI must evaluate the dependency aliases defined in create_app.
from collections.abc import Callable
from datetime import UTC, date, datetime
from typing import Annotated

from fastapi import Depends, FastAPI, Header, Query, Request
from fastapi.responses import JSONResponse, Response

from . import analysis
from .cache import FileCache, ResultCache
from .config import Settings
from .db import Repository, RollupStatus
from .exports import summary_workbook
from .scope import MANAGEMENT, Scope, ScopeError, parse_scope, token_matches

MAX_WINDOW_DAYS = 731  # Same cap as the BFF reports.

_HEADERS = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
}


class ProblemError(Exception):
    def __init__(self, status: int, code: str, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


def _day(value: str | None, name: str) -> date:
    try:
        if value is None or len(value) != 10:
            raise ValueError
        return date.fromisoformat(value)
    except ValueError:
        raise ProblemError(400, "validation", f"'{name}' must be a date (YYYY-MM-DD).") from None


def _window(start: str | None, end: str | None) -> tuple[date, date]:
    a, b = _day(start, "from"), _day(end, "to")
    if b < a:
        raise ProblemError(400, "validation", "'to' must be greater than or equal to 'from'.")
    if (b - a).days > MAX_WINDOW_DAYS:
        raise ProblemError(400, "validation", f"Reports support a maximum window of {MAX_WINDOW_DAYS} days.")
    return a, b


def create_app(
    settings: Settings,
    repository: Repository,
    *,
    clock: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> FastAPI:
    if not settings.service_token:
        raise RuntimeError("FORGE_ANALYTICS_TOKEN must be set; the service never runs unauthenticated.")

    app = FastAPI(title="forge-analytics", docs_url=None, redoc_url=None, openapi_url=None)
    results = ResultCache(settings.cache_entries)
    files = FileCache(settings.reports_dir)
    app.state.results = results

    @app.exception_handler(ProblemError)
    @app.exception_handler(ScopeError)
    async def problem(_: Request, error: Exception) -> JSONResponse:
        status = getattr(error, "status", 500)
        return JSONResponse(
            {
                "type": getattr(error, "code", "error"),
                "status": status,
                "detail": getattr(error, "detail", ""),
            },
            status_code=status,
            headers=_HEADERS,
            media_type="application/problem+json",
        )

    def scope(
        authorization: Annotated[str | None, Header()] = None,
        x_forge_role: Annotated[str | None, Header()] = None,
        x_forge_branch: Annotated[str | None, Header()] = None,
        x_forge_branches: Annotated[str | None, Header()] = None,
    ) -> Scope:
        if not token_matches(settings.service_token, authorization):
            raise ScopeError(401, "unauthenticated", "Missing or invalid service token.")
        return parse_scope(x_forge_role, x_forge_branch, x_forge_branches)

    Caller = Annotated[Scope, Depends(scope)]
    From = Annotated[str | None, Query(alias="from")]
    To = Annotated[str | None, Query(alias="to")]

    def fresh(branches: tuple[str, ...]) -> RollupStatus:
        status = repository.status(branches)
        if status.oldest is None:
            raise ProblemError(503, "rollup-missing", "No rollup yet for this branch.")
        age = (clock() - status.oldest).total_seconds()
        if age > settings.max_staleness_seconds:
            raise ProblemError(503, "rollup-stale", "The rollup is older than the allowed staleness.")
        return status

    def ok(body: dict[str, object]) -> JSONResponse:
        return JSONResponse(body, headers=_HEADERS)

    @app.get("/health")
    def health() -> JSONResponse:
        return ok({"status": "ok"})

    @app.get("/v1/insights/daily-totals")
    def daily_totals(caller: Caller, start: From = None, end: To = None) -> JSONResponse:
        caller.require(MANAGEMENT)
        a, b = _window(start, end)
        branches = (caller.branch_id,)
        status = fresh(branches)
        body = results.get_or_compute(
            ("daily-totals", branches, a, b, status.version),
            lambda: analysis.daily_totals(repository.daily(branches, a, b)),
        )
        return ok(
            {
                "branchId": caller.branch_id,
                "fromDay": a.isoformat(),
                "toDay": b.isoformat(),
                **body,
                "rolledUpAt": status.oldest.isoformat(),
            }
        )  # type: ignore[union-attr]

    @app.get("/v1/insights/monthly")
    def monthly(caller: Caller, start: From = None, end: To = None) -> JSONResponse:
        caller.require(MANAGEMENT)
        a, b = _window(start, end)
        branches = (caller.branch_id,)
        status = fresh(branches)
        months = results.get_or_compute(
            ("monthly", branches, a, b, status.version),
            lambda: analysis.monthly_trends(
                repository.daily(branches, a, b), repository.payment_methods(branches, a, b)
            ),
        )
        return ok(
            {
                "branchId": caller.branch_id,
                "fromDay": a.isoformat(),
                "toDay": b.isoformat(),
                "months": months,
                "rolledUpAt": status.oldest.isoformat(),
            }
        )  # type: ignore[union-attr]

    @app.get("/v1/insights/breakdowns")
    def breakdowns(caller: Caller, start: From = None, end: To = None) -> JSONResponse:
        caller.require(MANAGEMENT)
        a, b = _window(start, end)
        branches = (caller.branch_id,)
        status = fresh(branches)
        body = results.get_or_compute(
            ("breakdowns", branches, a, b, status.version),
            lambda: analysis.breakdowns(
                repository.payment_methods(branches, a, b), repository.hourly_checkins(branches, a, b)
            ),
        )
        return ok(
            {
                "branchId": caller.branch_id,
                "fromDay": a.isoformat(),
                "toDay": b.isoformat(),
                **body,
                "rolledUpAt": status.oldest.isoformat(),
            }
        )  # type: ignore[union-attr]

    @app.get("/v1/owner/branch-totals")
    def branch_totals(caller: Caller, start: From = None, end: To = None) -> JSONResponse:
        branches = caller.owner_branches()
        a, b = _window(start, end)
        status = fresh(branches)
        body = results.get_or_compute(
            ("branch-totals", branches, a, b, status.version),
            lambda: analysis.owner_branch_totals(
                repository.daily(branches, a, b), repository.branches(branches)
            ),
        )
        return ok(
            {
                "fromDay": a.isoformat(),
                "toDay": b.isoformat(),
                **body,
                "rolledUpAt": status.oldest.isoformat(),
            }
        )  # type: ignore[union-attr]

    @app.get("/v1/exports/summary.xlsx")
    def export_summary(caller: Caller, start: From = None, end: To = None) -> Response:
        caller.require(MANAGEMENT)
        a, b = _window(start, end)
        branches = (caller.branch_id,)
        status = fresh(branches)
        info = repository.branches(branches)
        if not info:
            raise ProblemError(404, "not-found", "Branch not found.")
        rolled = status.oldest.isoformat()  # type: ignore[union-attr]
        data = files.get_or_render(
            ("summary.xlsx", branches, a, b, status.version),
            ".xlsx",
            lambda: summary_workbook(
                info[0],
                a,
                b,
                repository.daily(branches, a, b),
                repository.payment_methods(branches, a, b),
                repository.hourly_checkins(branches, a, b),
                rolled,
            ),
        )
        return Response(
            data,
            media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            headers={
                **_HEADERS,
                "Content-Disposition": f'attachment; filename="forge-summary-{a}-to-{b}.xlsx"',
            },
        )

    return app


def production_app() -> FastAPI:  # pragma: no cover - wiring only, used by uvicorn --factory
    from . import telemetry
    from .db import PostgresRepository, read_pool

    settings = Settings.from_env()
    app = create_app(settings, PostgresRepository(read_pool(settings.read_url, settings.pool_max)))
    if telemetry.export_configured():
        telemetry.instrument(app)
    return app
