# ADR 0008: Grafana Cloud (free tier) for observability

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

There is no log shipping, dashboard or alerting today.

## Decision

Export OpenTelemetry traces, metrics and logs from the API and worker to Grafana Cloud. Dashboards and alert rules live as code in `infra/observability/` (5xx rate, p95 latency, maintenance staleness, login-throttle spikes, DB errors).

## Consequences

Request bodies and personal data are never exported. Sampling and log levels keep usage inside the free tier.
