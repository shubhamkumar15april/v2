from __future__ import annotations

import threading

import pytest
from fastapi.testclient import TestClient
from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
from opentelemetry.sdk.metrics import MeterProvider
from opentelemetry.sdk.metrics.export import InMemoryMetricReader
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import SimpleSpanProcessor
from opentelemetry.sdk.trace.export.in_memory_span_exporter import InMemorySpanExporter

from forge_analytics import cli, telemetry
from forge_analytics.api import create_app

from .conftest import NOW, TOKEN


@pytest.fixture
def recorded(monkeypatch):
    """The job instruments, writing to memory: a function that gives name -> [(attributes, value)]."""
    reader = InMemoryMetricReader()
    meter = MeterProvider(metric_readers=[reader]).get_meter("Forge")
    monkeypatch.setattr(telemetry, "_runs", meter.create_counter("forge.job.runs"))
    monkeypatch.setattr(telemetry, "_duration", meter.create_histogram("forge.job.duration"))
    monkeypatch.setattr(telemetry, "_last_success", {})
    meter.create_observable_gauge(
        "forge.job.last_success_unixtime", callbacks=[telemetry._observe_last_success]
    )

    def read() -> dict[str, list[tuple[dict[str, object], object]]]:
        data = reader.get_metrics_data()
        return {
            metric.name: [(dict(p.attributes), getattr(p, "value", None)) for p in metric.data.data_points]
            for resource in data.resource_metrics
            for scope in resource.scope_metrics
            for metric in scope.metrics
        }

    return read


def test_nothing_is_sent_without_an_endpoint(monkeypatch):
    monkeypatch.delenv("OTEL_EXPORTER_OTLP_ENDPOINT", raising=False)
    assert telemetry.start() is False
    monkeypatch.setenv("OTEL_EXPORTER_OTLP_ENDPOINT", "  ")
    assert telemetry.export_configured() is False


def test_a_job_counts_its_outcome_and_only_success_moves_the_last_run(recorded):
    with telemetry.job("analytics-rollup", clock=lambda: 1000.9):
        pass
    with pytest.raises(ValueError), telemetry.job("analytics-rollup", clock=lambda: 2000):
        raise ValueError("database is away")
    figures = recorded()
    assert sorted((a["outcome"], v) for a, v in figures["forge.job.runs"]) == [("failed", 1), ("success", 1)]
    assert figures["forge.job.last_success_unixtime"] == [({telemetry.JOB: "analytics-rollup"}, 1000)]
    assert "forge.job.duration" in figures


def test_the_schedule_goes_on_after_a_failed_run_and_stops_when_told(monkeypatch, settings, recorded):
    stop = threading.Event()
    runs: list[int] = []

    def rollup(*_):
        runs.append(1)
        if len(runs) == 1:
            raise RuntimeError("database is away")
        stop.set()

    monkeypatch.setattr(cli, "_rollup", rollup)
    monkeypatch.setattr(cli, "_export_last_month", lambda _: None)
    monkeypatch.setattr(stop, "wait", lambda _: None)
    cli._schedule(settings, stop)
    assert sorted((a["outcome"], v) for a, v in recorded()["forge.job.runs"]) == [
        ("failed", 1),
        ("success", 1),
    ]


def test_run_serves_and_rolls_up_in_one_process(monkeypatch, settings):
    from dataclasses import replace

    started = threading.Event()
    stopped: list[bool] = []

    def schedule(_, stop):
        started.set()
        stopped.append(stop.wait(5))

    monkeypatch.setattr(cli, "_schedule", schedule)
    monkeypatch.setattr(cli, "_serve", lambda host, port: started.wait(5))
    cli._run(replace(settings, rollup_url="postgresql://rollup"), "127.0.0.1", 8090)
    assert stopped == [True]
    with pytest.raises(SystemExit, match="FORGE_ROLLUP_DATABASE_URL"):
        cli._run(replace(settings, rollup_url=""), "127.0.0.1", 8090)


def test_requests_join_the_callers_trace_without_naming_the_branch(settings, repo):
    spans = InMemorySpanExporter()
    tracer = TracerProvider()
    tracer.add_span_processor(SimpleSpanProcessor(spans))
    app = create_app(settings, repo, clock=lambda: NOW)
    FastAPIInstrumentor.instrument_app(
        app, tracer_provider=tracer, excluded_urls="health", exclude_spans=["receive", "send"]
    )
    trace_id = "0af7651916cd43dd8448eb211c80319c"
    with TestClient(app) as client:
        client.get("/health")
        client.get(
            "/v1/insights/daily-totals?from=2026-12-01&to=2026-12-31",
            headers={
                "traceparent": f"00-{trace_id}-b7ad6b7169203331-01",
                "Authorization": f"Bearer {TOKEN}",
                "X-Forge-Role": "owner",
                "X-Forge-Branch": "br_a",
            },
        )
    (span,) = spans.get_finished_spans()
    assert format(span.context.trace_id, "032x") == trace_id
    assert span.name == "GET /v1/insights/daily-totals"
    assert "br_a" not in str(dict(span.attributes)) and TOKEN not in str(dict(span.attributes))
