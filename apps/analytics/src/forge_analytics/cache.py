"""Result caches. Keys include the rollup version, so a new rollup run invalidates by itself.

The in-process cache holds JSON-ready results; the file cache holds rendered exports (xlsx) on disk.
Neither needs Redis: the service runs as one small process (see CLAUDE.md, "No Redis").
"""

from __future__ import annotations

import hashlib
import os
import threading
from collections import OrderedDict
from collections.abc import Callable
from pathlib import Path
from typing import TypeVar

T = TypeVar("T")


class ResultCache:
    def __init__(self, max_entries: int) -> None:
        self._max = max_entries
        self._items: OrderedDict[tuple[object, ...], object] = OrderedDict()
        self._lock = threading.Lock()
        self.hits = 0
        self.misses = 0

    def get_or_compute(self, key: tuple[object, ...], compute: Callable[[], T]) -> T:
        if self._max <= 0:
            return compute()
        with self._lock:
            if key in self._items:
                self._items.move_to_end(key)
                self.hits += 1
                return self._items[key]  # type: ignore[return-value]
            self.misses += 1
        value = compute()
        with self._lock:
            self._items[key] = value
            self._items.move_to_end(key)
            while len(self._items) > self._max:
                self._items.popitem(last=False)
        return value


class FileCache:
    """Rendered files under `<root>/cache`, named by a hash of the key; oldest pruned beyond `keep`."""

    def __init__(self, root: Path, keep: int = 200) -> None:
        self._dir = root / "cache"
        self._keep = keep

    def path_for(self, key: tuple[object, ...], suffix: str) -> Path:
        digest = hashlib.sha256(repr(key).encode()).hexdigest()[:32]
        return self._dir / f"{digest}{suffix}"

    def get_or_render(self, key: tuple[object, ...], suffix: str, render: Callable[[], bytes]) -> bytes:
        path = self.path_for(key, suffix)
        if path.exists():
            return path.read_bytes()
        data = render()
        self._dir.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(f"{suffix}.{os.getpid()}.tmp")
        tmp.write_bytes(data)
        tmp.replace(path)
        self._prune()
        return data

    def _prune(self) -> None:
        files = sorted(self._dir.glob("*.*"), key=lambda p: p.stat().st_mtime)
        for old in files[: max(0, len(files) - self._keep)]:
            old.unlink(missing_ok=True)
