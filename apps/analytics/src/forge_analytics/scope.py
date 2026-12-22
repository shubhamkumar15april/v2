"""Who is asking, and which branches they may read.

The service sits behind the BFF/API (one origin, no CORS). The caller has already authenticated the
user and resolved the session branch; it forwards that scope in headers together with the shared
service token. Role groups mirror `apps/web/src/server/domain/access.ts` and `ForgeAccess` (.NET).
"""

from __future__ import annotations

import hmac
import re
from dataclasses import dataclass

ROLES = ("owner", "manager", "reception", "trainer", "member")
OWNERS = frozenset({"owner"})
MANAGEMENT = frozenset({"owner", "manager"})
DESK = frozenset({"owner", "manager", "reception"})
STAFF = frozenset({"owner", "manager", "reception", "trainer"})

# Branch ids are opaque text keys (`br_…`). Bound the size of anything echoed into a cache key.
_BRANCH_ID = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
MAX_BRANCHES = 50


class ScopeError(Exception):
    """The request carries no valid scope (401) or the role may not do this (403)."""

    def __init__(self, status: int, code: str, detail: str) -> None:
        super().__init__(detail)
        self.status = status
        self.code = code
        self.detail = detail


@dataclass(frozen=True, slots=True)
class Scope:
    role: str
    # The session's branch: every single-branch report is filtered by it.
    branch_id: str
    # Branches the user belongs to (owners only; used for cross-branch totals). Always contains branch_id.
    branch_ids: tuple[str, ...]

    def require(self, group: frozenset[str]) -> None:
        if self.role not in group:
            raise ScopeError(403, "forbidden", "Your role cannot read this report.")

    def owner_branches(self) -> tuple[str, ...]:
        """Cross-branch reads are for owners only; everyone else is held to the session branch."""
        self.require(OWNERS)
        return self.branch_ids


def token_matches(expected: str, authorization: str | None) -> bool:
    if not expected or not authorization or not authorization.startswith("Bearer "):
        return False
    return hmac.compare_digest(expected.encode(), authorization[len("Bearer ") :].strip().encode())


def parse_scope(role: str | None, branch: str | None, branches: str | None) -> Scope:
    role = (role or "").strip()
    branch = (branch or "").strip()
    if role not in ROLES or not _BRANCH_ID.match(branch):
        raise ScopeError(401, "unauthenticated", "Missing or invalid caller scope.")
    extra = [b.strip() for b in (branches or "").split(",") if b.strip()]
    if len(extra) > MAX_BRANCHES or any(not _BRANCH_ID.match(b) for b in extra):
        raise ScopeError(400, "validation", "Invalid branch list.")
    # Only owners carry a branch list; for any other role it is ignored, never trusted.
    ids = sorted({branch, *extra}) if role in OWNERS else [branch]
    return Scope(role=role, branch_id=branch, branch_ids=tuple(ids))
