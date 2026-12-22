import pytest

from forge_analytics.scope import MANAGEMENT, ScopeError, parse_scope, token_matches


def test_token_is_compared_exactly():
    assert token_matches("secret", "Bearer secret")
    assert not token_matches("secret", "Bearer secreT")
    assert not token_matches("secret", "secret")
    assert not token_matches("secret", None)
    # An unset token never matches, even an empty bearer.
    assert not token_matches("", "Bearer ")


def test_owner_gets_session_branch_plus_their_branches():
    scope = parse_scope("owner", "br_a", "br_c, br_b")
    assert scope.branch_ids == ("br_a", "br_b", "br_c")
    assert scope.owner_branches() == ("br_a", "br_b", "br_c")


def test_non_owner_branch_list_is_ignored_and_cross_branch_is_refused():
    scope = parse_scope("manager", "br_a", "br_b,br_c")
    assert scope.branch_ids == ("br_a",)
    with pytest.raises(ScopeError) as error:
        scope.owner_branches()
    assert error.value.status == 403


@pytest.mark.parametrize("role", ["reception", "trainer", "member"])
def test_management_group_matches_access_ts(role):
    with pytest.raises(ScopeError):
        parse_scope(role, "br_a", None).require(MANAGEMENT)
    parse_scope("manager", "br_a", None).require(MANAGEMENT)
    parse_scope("owner", "br_a", None).require(MANAGEMENT)


@pytest.mark.parametrize(
    ("role", "branch", "branches", "status"),
    [
        ("admin", "br_a", None, 401),
        ("manager", "", None, 401),
        ("manager", "br a';--", None, 401),
        ("owner", "br_a", "ok,bad id", 400),
        ("owner", "br_a", ",".join(f"b{i}" for i in range(51)), 400),
    ],
)
def test_invalid_scope_is_rejected(role, branch, branches, status):
    with pytest.raises(ScopeError) as error:
        parse_scope(role, branch, branches)
    assert error.value.status == status
