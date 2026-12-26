# Observability (Grafana)

Three services report to one Grafana with OpenTelemetry ([ADR 0008](../../docs/adr/0008-grafana-cloud-observability.md)):

| Service | Sends | Set up in |
| --- | --- | --- |
| `forge-api` | traces, metrics, logs | `apps/api/src/BuildingBlocks/Forge.Infrastructure/Observability` |
| `forge-worker` | traces, metrics, logs | the same |
| `forge-analytics` (Python) | traces, metrics | `apps/analytics/src/forge_analytics/telemetry.py` |

A report that the .NET API reads from the Python service is one trace through both. Both use the same job metrics, so one panel and one kind of alert cover the C# and the Python jobs. The BFF on Cloudflare Workers is not in this Grafana yet (last section).

 Nothing leaves the process unless an OTLP endpoint is configured. Request bodies and personal data are never recorded, and health probes are not traced.

| File | Purpose |
| --- | --- |
| `dashboards/forge-overview.json` | Requests/s, 5xx ratio, p95 latency by route, 429s, database p95, job runs, minutes since the last maintenance and the last analytics rollup, capacity |
| `alerts/forge-alerts.json` | 5xx ratio > 2 %, p95 > 500 ms, maintenance stale > 45 min, analytics rollup stale > 90 min, sign-in throttling spike, database unavailable (503) |
| `provisioning/dashboards.yaml` | Tells the local Grafana where the dashboard is |
| `validate.mjs` | CI check for the dashboard and alerts (`node infra/observability/validate.mjs`) |

## Grafana on your own machine

The `grafana` profile of `infra/docker/compose.yaml` runs Grafana with its metric, trace and log stores in one container, with this dashboard and these alerts already loaded. It is for development and for trying a change to a query, not for production.

```powershell
docker compose -f infra/docker/compose.yaml --profile grafana --profile analytics up -d
```

In `infra/docker/.env`, set `OTEL_EXPORTER_OTLP_ENDPOINT=http://grafana:4318` first (`.env.example` lists the rest). Open `http://127.0.0.1:3300`: anyone on the machine can look; changing something needs `FORGE_GRAFANA_ADMIN_PASSWORD`. It may use up to 1.5 GB of memory.

## Set up Grafana Cloud (free tier)

1. Create a Grafana Cloud stack. Under **Connections → OpenTelemetry (OTLP)**, note the OTLP endpoint (e.g. `https://otlp-gateway-prod-<region>.grafana.net/otlp`) and the instance ID. Create an access-policy token with `metrics:write`, `logs:write` and `traces:write`.
2. Set these in `infra/docker/.env` (never committed). The API, the worker and the Python service all read the three `OTEL_` settings:
   ```env
   OTEL_EXPORTER_OTLP_ENDPOINT=https://otlp-gateway-prod-<region>.grafana.net/otlp
   OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
   OTEL_EXPORTER_OTLP_HEADERS=Authorization=Basic <base64 of instanceId:token>
   Forge__Observability__Environment=production
   Forge__Observability__TraceSampleRatio=0.2
   ```
3. Import `dashboards/forge-overview.json` (Dashboards → New → Import) and choose the stack's Prometheus data source.
4. Import the alert rules: replace `$PROMETHEUS_UID` in `alerts/forge-alerts.json` with the data source UID, then load the file with Grafana's alerting provisioning API (`POST /api/v1/provisioning/alert-rules`, one rule per call) or by recreating the rules in the UI. Add a contact point (email) and route `severity=critical` to it.

## Staying inside the free tier

- **Traces:** 20 % of root traces are kept by default (`TraceSampleRatio`); child spans follow their parent.
- **Metrics:** labels are route templates, status codes and job names only, never ids or names.
- **Logs:** set `Serilog__MinimumLevel__Default=Warning` in production to send only warnings and errors.

## Writing a query

Checked against real data on 25 December 2026, with the packages in the lock files:

- A Forge job's name is in the label `job_name`. `job` belongs to Prometheus, which puts the service there (`forge/forge-worker`).
- Prometheus adds the unit to a name: `forge.job.last_success_unixtime` is stored as `forge_job_last_success_unixtime_seconds`.
- The maintenance alert and two panels used the other names until then, so they never matched anything. `validate.mjs` now refuses both mistakes.
- An alert on "has not run" reads `last_over_time(…[1d])`. Without it, a service that has stopped sends nothing, and the alert goes quiet when it should fire.

## The BFF on Cloudflare Workers

It runs outside the containers, so none of the above covers it. `apps/web/wrangler.jsonc` keeps its logs in Cloudflare's own dashboard. Cloudflare can also send a Worker's logs and traces to an OpenTelemetry address: create the destination for the Grafana Cloud endpoint in the Cloudflare dashboard, then name it under `observability.logs.destinations` and `observability.traces.destinations`. **Not set up:** it needs both accounts, and the current price of the export should be checked first.
