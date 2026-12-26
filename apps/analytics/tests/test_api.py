import io
from dataclasses import replace
from datetime import timedelta

import openpyxl
import pytest
from fastapi.testclient import TestClient

from forge_analytics.api import create_app
from tests.conftest import NOW, headers

WINDOW = {"from": "2026-12-01", "to": "2026-12-31"}


@pytest.fixture
def client(settings, repo):
    return TestClient(create_app(settings, repo, clock=lambda: NOW))


def test_refuses_to_start_without_a_token(settings, repo):
    with pytest.raises(RuntimeError):
        create_app(replace(settings, service_token=""), repo)


def test_health_needs_no_scope(client):
    assert client.get("/health").json() == {"status": "ok"}


def test_no_cors_headers_and_no_store(client):
    response = client.get(
        "/v1/insights/daily-totals", params=WINDOW, headers={**headers(), "Origin": "https://evil.example"}
    )
    assert response.status_code == 200
    assert not any(h.lower().startswith("access-control-") for h in response.headers)
    assert response.headers["cache-control"] == "private, no-store"
    # Preflight is not handled either.
    assert client.options("/v1/insights/daily-totals").status_code == 405


def test_docs_are_not_exposed(client):
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


@pytest.mark.parametrize(
    "bad",
    [
        {},
        {"Authorization": "Bearer wrong", "X-Forge-Role": "manager", "X-Forge-Branch": "br_a"},
        {"Authorization": headers()["Authorization"], "X-Forge-Role": "manager"},
    ],
)
def test_requests_without_token_or_scope_are_401(client, bad):
    response = client.get("/v1/insights/daily-totals", params=WINDOW, headers=bad)
    assert response.status_code == 401
    assert response.headers["content-type"].startswith("application/problem+json")


@pytest.mark.parametrize("role", ["reception", "trainer", "member"])
def test_reports_are_management_only(client, role):
    assert client.get("/v1/insights/daily-totals", params=WINDOW, headers=headers(role)).status_code == 403


def test_daily_totals_are_scoped_to_the_session_branch(client):
    body = client.get("/v1/insights/daily-totals", params=WINDOW, headers=headers("manager", "br_b")).json()
    assert body["branchId"] == "br_b"
    assert body["grossPaymentsMinor"] == 30_000
    assert body["rolledUpAt"] == (NOW - timedelta(minutes=7)).isoformat()


def test_owner_branch_list_does_not_widen_single_branch_reports(client):
    body = client.get(
        "/v1/insights/daily-totals", params=WINDOW, headers=headers("owner", "br_a", "br_b,br_c")
    ).json()
    assert body["grossPaymentsMinor"] == 150_000


def test_cross_branch_totals_are_owner_only(client):
    assert (
        client.get(
            "/v1/owner/branch-totals", params=WINDOW, headers=headers("manager", "br_a", "br_b")
        ).status_code
        == 403
    )
    body = client.get(
        "/v1/owner/branch-totals", params=WINDOW, headers=headers("owner", "br_a", "br_b")
    ).json()
    assert [b["branchId"] for b in body["branches"]] == ["br_b", "br_a"]
    assert body["totalsByCurrency"][0]["grossPaymentsMinor"] == 180_000


@pytest.mark.parametrize(
    ("params", "detail"),
    [
        ({"from": "2026-12-31", "to": "2026-12-01"}, "'to' must be greater"),
        ({"from": "2026-1-1", "to": "2026-12-01"}, "'from' must be a date"),
        ({"to": "2026-12-01"}, "'from' must be a date"),
        ({"from": "2024-01-01", "to": "2026-12-01"}, "maximum window of 731 days"),
    ],
)
def test_window_validation(client, params, detail):
    response = client.get("/v1/insights/daily-totals", params=params, headers=headers())
    assert response.status_code == 400
    assert detail in response.json()["detail"]


def test_missing_or_stale_rollup_is_503_so_the_caller_falls_back(client, repo):
    repo.rolled.pop("br_a")
    missing = client.get("/v1/insights/daily-totals", params=WINDOW, headers=headers())
    assert (missing.status_code, missing.json()["type"]) == (503, "rollup-missing")
    repo.rolled["br_a"] = NOW - timedelta(hours=2)
    stale = client.get("/v1/insights/daily-totals", params=WINDOW, headers=headers())
    assert (stale.status_code, stale.json()["type"]) == (503, "rollup-stale")


def test_results_are_cached_until_the_next_rollup(client, repo):
    for _ in range(3):
        assert client.get("/v1/insights/daily-totals", params=WINDOW, headers=headers()).status_code == 200
    assert repo.calls["daily"] == 1
    assert repo.calls["status"] == 3  # one primary-key lookup per request
    repo.rolled["br_a"] = NOW - timedelta(minutes=1)  # a rollup landed
    client.get("/v1/insights/daily-totals", params=WINDOW, headers=headers())
    assert repo.calls["daily"] == 2


def test_monthly_and_breakdowns(client):
    months = client.get(
        "/v1/insights/monthly", params={"from": "2026-12-01", "to": "2027-01-31"}, headers=headers()
    ).json()["months"]
    assert [m["month"] for m in months] == ["2026-12", "2027-01"]
    parts = client.get("/v1/insights/breakdowns", params=WINDOW, headers=headers()).json()
    assert parts["paymentMethods"][0]["method"] == "cash"


def test_xlsx_export_is_cached_on_disk_and_escapes_formulas(client, repo, settings):
    first = client.get("/v1/exports/summary.xlsx", params=WINDOW, headers=headers())
    assert first.status_code == 200
    assert (
        first.headers["content-disposition"]
        == 'attachment; filename="forge-summary-2026-12-01-to-2026-12-31.xlsx"'
    )
    again = client.get("/v1/exports/summary.xlsx", params=WINDOW, headers=headers())
    assert again.content == first.content
    assert repo.calls["daily"] == 1
    assert len(list((settings.reports_dir / "cache").glob("*.xlsx"))) == 1

    book = openpyxl.load_workbook(io.BytesIO(first.content))
    assert book.sheetnames == [
        "About",
        "Accounts",
        "Daily",
        "Monthly",
        "Payment methods",
        "Check-ins by hour",
    ]
    accounts = list(book["Accounts"].iter_rows(values_only=True))
    assert accounts[0][:2] == ("Month", "Cash (INR)")
    # Rupees: cash 1,100, other (an unknown method) 400, received 1,500, refunds 100, expenses 40, balance 1,360.
    assert accounts[1] == ("2026-12", 1100, 0, 0, 0, 0, 400, 1500, 100, 40, 1360)
    assert accounts[2] == ("Total", *accounts[1][1:])
    methods = [row[0] for row in book["Payment methods"].iter_rows(min_row=2, values_only=True)]
    assert methods == ["cash", "'=upi"]
    daily = list(book["Daily"].iter_rows(min_row=2, values_only=True))
    assert len(daily) == 2 and daily[0][1] == 100_000
