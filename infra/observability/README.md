# Observability (Grafana Cloud)

The API (`forge-api`) and worker (`forge-worker`) send traces, metrics and logs with OpenTelemetry ([ADR 0008](../../docs/adr/0008-grafana-cloud-observability.md)). The setup lives in `apps/api/src/BuildingBlocks/Forge.Infrastructure/Observability`. Nothing leaves the process unless an OTLP endpoint is configured. Request bodies and personal data are never recorded, and health probes are not traced.

| File | Purpose |
| --- | --- |
| `dashboards/forge-overview.json` | Requests/s, 5xx ratio, p95 latency by route, 429s, database p95, job runs, minutes since last maintenance |
| `alerts/forge-alerts.json` | 5xx ratio > 2 %, p95 > 500 ms, maintenance stale > 45 min, sign-in throttling spike, database unavailable (503) |
| `validate.mjs` | CI check for both files (`node infra/observability/validate.mjs`) |

## Set up Grafana Cloud (free tier)

1. Create a Grafana Cloud stack. Under **Connections → OpenTelemetry (OTLP)**, note the OTLP endpoint (e.g. `https://otlp-gateway-prod-<region>.grafana.net/otlp`) and the instance ID. Create an access-policy token with `metrics:write`, `logs:write` and `traces:write`.
2. Set these on the API and worker containers (`infra/docker/.env`, never committed):
   ```env
   OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp-gateway-prod-<region>.grafana.net/otlp
   OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
   OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic <base64 of instanceId:token>
   Forge__Observability__Environment=production
   Forge__Observability__TraceSampleRatio=0.2
   ```
3. Import `dashboards/forge-overview.json` (Dashboards → New → Import) and choose the stack's Prometheus data source.
4. Import the alert rules: replace `PROMETHEUS_UID` in `alerts/forge-alerts.json` with the data source UID, then load the file with Grafana's alerting provisioning API (`POST /api/v1/provisioning/alert-rules`, one rule per call) or by recreating the rules in the UI. Add a contact point (email) and route `severity=critical` to it.

## Staying inside the free tier

- **Traces:** 20 % of root traces are kept by default (`TraceSampleRatio`); child spans follow their parent.
- **Metrics:** labels are route templates, status codes and job names only, never ids or names.
- **Logs:** set `Serilog__MinimumLevel__Default=Warning` in production to send only warnings and errors.

The first data shows which Npgsql metric names your version emits. If the database panel stays empty, adjust its query to the `db_client_*` metric you see in the Explore view.
