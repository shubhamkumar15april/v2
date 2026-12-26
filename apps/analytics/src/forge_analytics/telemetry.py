"""OpenTelemetry for this service (ADR 0008), next to the API's and the worker's in the same Grafana.

Nothing leaves the process unless `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Job figures use the worker's metric names and
labels, so one dashboard and one alert cover every job. Requests carry the API's trace, so a report shows as one trace
from the API through this service. Labels are route templates, status codes and job names: never a branch, a name or an
amount.
"""

from __future__ import annotations

import os
import threading
import time
from collections.abc import Callable, Iterable, Iterator
from contextlib import contextmanager
from importlib.metadata import version

from fastapi import FastAPI
from opentelemetry import metrics
from opentelemetry.metrics import CallbackOptions, Observation

SERVICE_NAME = "forge-analytics"
# As in ForgeTelemetry.cs. Not `job`: Prometheus sets that label itself, to the service, and would drop ours.
JOB = "job_name"

_meter = metrics.get_meter("Forge")
_runs = _meter.create_counter(
    "forge.job.runs", unit="{run}", description="Background job runs by job and outcome."
)
_duration = _meter.create_histogram("forge.job.duration", unit="s", description="Background job run time.")
_last_success: dict[str, float] = {}
_gate = threading.Lock()


def _observe_last_success(_: CallbackOptions) -> Iterable[Observation]:
    with _gate:
        return [Observation(at, {JOB: job}) for job, at in _last_success.items()]


_meter.create_observable_gauge(
    "forge.job.last_success_unixtime",
    callbacks=[_observe_last_success],
    unit="s",
    description="Unix time of the last successful run per job; alert when it stops advancing.",
)


@contextmanager
def job(name: str, clock: Callable[[], float] = time.time) -> Iterator[None]:
    """Count and time one run of a job; an exception counts as failed and goes on to the caller."""
    started = time.perf_counter()
    outcome = "failed"
    try:
        yield
        outcome = "success"
        with _gate:
            _last_success[name] = int(clock())
    finally:
        _runs.add(1, {JOB: name, "outcome": outcome})
        _duration.record(time.perf_counter() - started, {JOB: name})


def export_configured() -> bool:
    return bool(os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT", "").strip())


def start() -> bool:
    """Send metrics and traces to the configured endpoint; False when there is none."""
    if not export_configured():
        return False
    # Read by the instrumentation when it is first used: the metric names the .NET API sends.
    os.environ.setdefault("OTEL_SEMCONV_STABILITY_OPT_IN", "http")

    from opentelemetry import trace
    from opentelemetry.exporter.otlp.proto.http.metric_exporter import OTLPMetricExporter
    from opentelemetry.exporter.otlp.proto.http.trace_exporter import OTLPSpanExporter
    from opentelemetry.sdk.metrics import MeterProvider
    from opentelemetry.sdk.metrics.export import PeriodicExportingMetricReader
    from opentelemetry.sdk.resources import Resource
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import BatchSpanProcessor

    resource = Resource.create(
        {
            "service.name": SERVICE_NAME,
            "service.namespace": "forge",
            "service.version": version("forge-analytics"),
            "deployment.environment.name": os.environ.get("FORGE_ENVIRONMENT", "production"),
        }
    )
    metrics.set_meter_provider(
        MeterProvider(resource=resource, metric_readers=[PeriodicExportingMetricReader(OTLPMetricExporter())])
    )
    # The sampler comes from OTEL_TRACES_SAMPLER and OTEL_TRACES_SAMPLER_ARG.
    tracer = TracerProvider(resource=resource)
    tracer.add_span_processor(BatchSpanProcessor(OTLPSpanExporter()))
    trace.set_tracer_provider(tracer)
    return True


def instrument(app: FastAPI) -> None:
    """Request durations by route and a span per request; health probes are left out."""
    from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor

    FastAPIInstrumentor.instrument_app(app, excluded_urls="health", exclude_spans=["receive", "send"])
