"""Settings, read once from the environment. Nothing here has a production default."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path


def _int(name: str, default: int, low: int, high: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    value = int(raw)
    if not low <= value <= high:
        raise ValueError(f"{name} must be between {low} and {high}.")
    return value


@dataclass(frozen=True, slots=True)
class Settings:
    # forge_analytics (read-only, rollup tables only). Used by the HTTP service.
    read_url: str
    # forge_rollup (reads aggregated source columns, writes rollup tables). Used by the rollup job.
    rollup_url: str
    # Shared secret the BFF/API sends as a bearer token. Empty = the HTTP service refuses to start.
    service_token: str
    # Days before today that every run recomputes (late check-ins, snapshot metrics).
    lookback_days: int
    # Overlap re-scanned behind the watermark, for transactions that committed late.
    watermark_overlap_minutes: int
    # Seconds between scheduled rollup runs (`forge-analytics schedule`).
    schedule_seconds: int
    # Reports refuse (503, so the caller falls back to its SQL path) when the oldest rollup is older.
    max_staleness_seconds: int
    # Where scheduled jobs and exports write report files.
    reports_dir: Path
    # Entries kept in the in-process result cache.
    cache_entries: int
    # Connections in the read pool. Small on purpose: requests are cheap and cached.
    pool_max: int

    @staticmethod
    def from_env() -> Settings:
        return Settings(
            read_url=os.environ.get("FORGE_ANALYTICS_DATABASE_URL", "").strip(),
            rollup_url=os.environ.get("FORGE_ROLLUP_DATABASE_URL", "").strip(),
            service_token=os.environ.get("FORGE_ANALYTICS_TOKEN", "").strip(),
            lookback_days=_int("FORGE_ANALYTICS_LOOKBACK_DAYS", 2, 0, 60),
            watermark_overlap_minutes=_int("FORGE_ANALYTICS_WATERMARK_OVERLAP_MINUTES", 15, 0, 1440),
            schedule_seconds=_int("FORGE_ANALYTICS_SCHEDULE_SECONDS", 900, 60, 86_400),
            max_staleness_seconds=_int("FORGE_ANALYTICS_MAX_STALENESS_SECONDS", 3600, 60, 7 * 86_400),
            reports_dir=Path(os.environ.get("FORGE_ANALYTICS_REPORTS_DIR", "reports")),
            cache_entries=_int("FORGE_ANALYTICS_CACHE_ENTRIES", 512, 0, 100_000),
            pool_max=_int("FORGE_ANALYTICS_POOL_MAX", 4, 1, 32),
        )
