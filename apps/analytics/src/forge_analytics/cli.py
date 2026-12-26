"""`forge-analytics` command line: run, serve, rollup, schedule, export, set-role-passwords."""

from __future__ import annotations

import argparse
import json
import logging
import os
import signal
import sys
import threading
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from . import telemetry
from .config import Settings

log = logging.getLogger("forge_analytics")


def _rollup(settings: Settings, branches: list[str] | None, rebuild_from: date | None) -> int:
    from .rollup import rollup_all

    runs = rollup_all(
        settings.rollup_url,
        lookback_days=settings.lookback_days,
        overlap_minutes=settings.watermark_overlap_minutes,
        branch_ids=branches,
        rebuild_from=rebuild_from,
    )
    for run in runs:
        log.info(
            json.dumps(
                {
                    "event": "rollup",
                    "branch": run.branch_id,
                    "days": run.days,
                    "first": run.first_day.isoformat() if run.first_day else None,
                    "last": run.last_day.isoformat() if run.last_day else None,
                    "ms": run.milliseconds,
                    "skipped": run.skipped,
                }
            )
        )
    return len(runs)


def _export_month(settings: Settings, month: str, out: Path, branches: list[str] | None) -> list[Path]:
    """Write `<out>/<branch>/<YYYY-MM>.xlsx` per branch from the rollups (read-only role)."""
    from .db import PostgresRepository, read_pool
    from .exports import summary_workbook

    start = date.fromisoformat(f"{month}-01")
    end = (start.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)
    pool = read_pool(settings.read_url, 1)
    repo = PostgresRepository(pool)
    written: list[Path] = []
    try:
        ids = tuple(branches) if branches else _all_branch_ids(pool)
        for info in repo.branches(ids):
            one = (info.id,)
            status = repo.status(one)
            data = summary_workbook(
                info,
                start,
                end,
                repo.daily(one, start, end),
                repo.payment_methods(one, start, end),
                repo.hourly_checkins(one, start, end),
                status.newest.isoformat() if status.newest else "never",
            )
            target = out / info.id / f"{month}.xlsx"
            target.parent.mkdir(parents=True, exist_ok=True)
            tmp = target.with_suffix(".xlsx.tmp")
            tmp.write_bytes(data)
            tmp.replace(target)
            written.append(target)
    finally:
        pool.close()
    return written


def _all_branch_ids(pool) -> tuple[str, ...]:  # type: ignore[no-untyped-def]
    with pool.connection() as conn:
        return tuple(r[0] for r in conn.execute("SELECT id FROM forge.branches ORDER BY id").fetchall())


def _export_last_month(settings: Settings) -> None:
    """Last month's workbooks, once: a marker file says they are written."""
    last_month = (datetime.now(UTC).date().replace(day=1) - timedelta(days=1)).strftime("%Y-%m")
    marker = settings.reports_dir / "monthly" / f".{last_month}.done"
    if not settings.read_url or marker.exists():
        return
    with telemetry.job("analytics-export"):
        written = _export_month(settings, last_month, settings.reports_dir / "monthly", None)
        marker.parent.mkdir(parents=True, exist_ok=True)
        marker.write_text(str(len(written)))
    log.info(json.dumps({"event": "monthly-export", "month": last_month, "files": len(written)}))


def _schedule(settings: Settings, stop: threading.Event) -> None:
    """Roll up every `schedule_seconds`; on the first run of a month, export last month's workbooks."""
    while not stop.is_set():
        try:
            with telemetry.job("analytics-rollup"):
                _rollup(settings, None, None)
            _export_last_month(settings)
        except Exception:  # keep the loop alive; the next run retries (dirty days are not lost)
            log.exception("scheduled run failed")
        stop.wait(settings.schedule_seconds)


def _serve(host: str, port: int) -> None:
    import uvicorn

    uvicorn.run(
        "forge_analytics.api:production_app",
        factory=True,
        host=host,
        port=port,
        workers=1,
        proxy_headers=False,
        server_header=False,
        access_log=False,
    )


def _run(settings: Settings, host: str, port: int) -> None:
    """The service and the rollup loop in one process. The database does the adding up, so the loop mostly waits."""
    if not settings.rollup_url:
        raise SystemExit("Set FORGE_ROLLUP_DATABASE_URL, or use `serve` and roll up elsewhere.")
    stop = threading.Event()
    jobs = threading.Thread(target=_schedule, args=(settings, stop), name="rollup", daemon=True)
    jobs.start()
    try:
        _serve(host, port)
    finally:
        # A rollup that is cut off is rolled back by the database, and the next start does its days again.
        stop.set()
        jobs.join(timeout=5)


def _set_role_passwords() -> None:
    """Operator step (admin URL): give forge_analytics / forge_rollup their passwords."""
    import psycopg
    from psycopg import sql

    admin = os.environ.get("FORGE_ANALYTICS_ADMIN_URL", "").strip()
    pairs = {
        "forge_analytics": os.environ.get("FORGE_ANALYTICS_ROLE_PASSWORD", ""),
        "forge_rollup": os.environ.get("FORGE_ROLLUP_ROLE_PASSWORD", ""),
    }
    if not admin:
        raise SystemExit("Set FORGE_ANALYTICS_ADMIN_URL (an admin connection, never the app role).")
    with psycopg.connect(admin, autocommit=True) as conn:
        for role, password in pairs.items():
            if not password:
                continue
            if len(password) < 32:
                raise SystemExit(f"The {role} password must be at least 32 characters long.")
            conn.execute(
                sql.SQL("ALTER ROLE {} LOGIN PASSWORD {}").format(sql.Identifier(role), sql.Literal(password))
            )
            print(f"Password set for {role}.")


def main(argv: list[str] | None = None) -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stdout)
    parser = argparse.ArgumentParser(prog="forge-analytics")
    sub = parser.add_subparsers(dest="command", required=True)
    for name, text in (
        ("run", "run the HTTP service and the schedule in one process"),
        ("serve", "run the HTTP service alone"),
    ):
        server = sub.add_parser(name, help=text)
        server.add_argument("--host", default="0.0.0.0")  # noqa: S104 - container network only
        server.add_argument("--port", type=int, default=8090)
    roll = sub.add_parser("rollup", help="roll up dirty days once")
    roll.add_argument("--branch", action="append", help="limit to a branch id (repeatable)")
    roll.add_argument("--rebuild-from", type=date.fromisoformat, help="recompute every day from this date")
    sub.add_parser("schedule", help="roll up every FORGE_ANALYTICS_SCHEDULE_SECONDS and export monthly files")
    export = sub.add_parser("export", help="write monthly workbooks from the rollups")
    export.add_argument("--month", required=True, help="YYYY-MM")
    export.add_argument("--branch", action="append")
    export.add_argument("--out", type=Path, default=None)
    sub.add_parser("set-role-passwords", help="operator: set the analytics role passwords")
    args = parser.parse_args(argv)
    settings = Settings.from_env()

    if args.command in ("run", "serve", "schedule"):
        telemetry.start()

    if args.command == "run":
        _run(settings, args.host, args.port)
    elif args.command == "serve":
        _serve(args.host, args.port)
    elif args.command == "rollup":
        _rollup(settings, args.branch, args.rebuild_from)
    elif args.command == "schedule":
        stop = threading.Event()
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, lambda *_: stop.set())
        _schedule(settings, stop)
    elif args.command == "export":
        out = args.out or settings.reports_dir / "monthly"
        for path in _export_month(settings, args.month, out, args.branch):
            print(path)
    elif args.command == "set-role-passwords":
        _set_role_passwords()


if __name__ == "__main__":  # pragma: no cover
    main()
