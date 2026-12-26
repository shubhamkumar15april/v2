# Deployment (Docker)

Containers, Compose, nginx, configuration mapping and CI/CD for the .NET services.

## Docker deployment plan

> **Status (2026-12-13):** Images, Compose, nginx, migrator and Data Protection key ring done and smoke-tested; images scanned with Trivy in CI. TLS, observability profile and production rollout not done.

### 1. Services (`infra/docker/compose.yaml`)

| Service | Image | Ports (internal) | Depends on | Notes |
| --- | --- | --- | --- | --- |
| `nginx` | `nginx:<stable>-alpine` (pinned digest) | 80, 443 → host | web, api | TLS (Let's Encrypt via certbot sidecar, or certificates from Cloudflare Tunnel), security headers, routing |
| `web` | `forge-web` (Next.js standalone, `node:24-alpine`, non-root) | 3000 | — | `NEXT_PUBLIC_FORGE_MODE=server`. No secrets after cutover |
| `api` | `forge-api` (`mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled`) | 8080 | postgres (healthy), migrator (completed) | Read-only root FS, `/tmp` tmpfs, health `/healthz` + `/api/v1/health` |
| `worker` | `forge-worker` (same base) | 8081 (dashboard, internal) | postgres, migrator | Hangfire server. `stop_grace_period: 60s` for graceful job shutdown |
| `migrator` | `forge-tools` | — | postgres | One-shot `Forge.Tools db migrate` as `forge_migrator`, then exits (`restart: "no"`) |
| `postgres` | `postgres:17-alpine` (dev/test, or self-hosted prod) | 5432 (internal only) | — | Volume `pgdata`, init script for roles and extensions, `shared_preload_libraries=pg_stat_statements` |
| `analytics` (profile `analytics`) | `forge-analytics` (Python 3.13) | 8090 (internal only) | — | Optional. Reports, rollup refresh and monthly workbooks in one container; both backends call it and fall back to SQL |
| `grafana` (profile `grafana`) | `grafana/otel-lgtm` | 3300 (this computer only) | — | Optional. Local dashboards, alerts and traces for the API, worker and Python; production can use Grafana Cloud |

Networks: `edge` (nginx ↔ web/api), `backend` (api/worker/migrator ↔ postgres; `internal: true`). The worker also needs **egress** (`egress` network) for providers and, for biometrics, the **gym LAN**.

**Supabase poolers:** the web app and the API may use the transaction pooler (`:6543`), CSV exports included. Migrations, setup and the worker's Hangfire storage need a session connection (`:5432`) and refuse `:6543`.

### 2. Images

- **API/Worker**: multi-stage build. Stage 1 `mcr.microsoft.com/dotnet/sdk:10.0` with `dotnet restore` (cached via `Directory.Packages.props`), then `dotnet publish -c Release -p:PublishReadyToRun=true` (optionally `InvariantGlobalization=false`, because phone and culture data are needed). Stage 2 is the chiseled runtime, `USER app`. No shell in the final image.
- **Web**: Stage 1 `node:24-alpine` with `npm ci`, then `NEXT_PUBLIC_FORGE_MODE=server npm run build` (`output: "standalone"`). Stage 2 copies `.next/standalone`, `.next/static` and `public`, then runs `node server.js`, non-root.
- Tags: `:<git-sha>` and `:<semver>`. SBOM (`docker buildx --sbom`) and provenance. Trivy scan in CI, failing on critical vulnerabilities.

### 3. nginx routing (`infra/proxy/nginx/forge.conf`)

```text
location /api/v1/  → proxy_pass http://api:8080;  client_max_body_size 6m; proxy_request_buffering off (CSV stream);
                     proxy_read_timeout 60s; no caching; pass X-Forwarded-For/Proto/Host; X-Request-ID ↔ X-Correlation-ID
location /ops/jobs → proxy_pass http://worker:8081; allow <admin CIDR>; deny all;   (optional)
location /         → proxy_pass http://web:3000;  static /_next/static with long immutable cache
security headers   → HSTS, CSP (from next.config.ts), XFO DENY, nosniff, Referrer-Policy, Permissions-Policy
```

The existing `infra/proxy/nginx/forge-public.conf` and `forge-lan.conf` are the starting point (LAN and public variants preserved). Caddy and Cloudflare Tunnel configs are kept as alternatives with the same path split.

### 4. Configuration and secrets

| Variable (current) | Target (.NET options) | Consumer |
| --- | --- | --- |
| `FORGE_DATABASE_URL` | `ConnectionStrings__Runtime` | api |
| `FORGE_IMPORT_DATABASE_URL` | `ConnectionStrings__Importer` | api |
| — | `ConnectionStrings__Jobs`, `ConnectionStrings__Migrator` | worker, migrator |
| `FORGE_APP_SECRET` | `Forge__AppSecret` (same value: HMAC for CSRF/cursors, `frg_bio` key derivation) | api, worker |
| `FORGE_MFA_KEY_ID` / `FORGE_MFA_KEYS` | `Forge__Mfa__KeyId` / `Forge__Mfa__Keys` | api |
| `FORGE_HEALTH_KEY_ID` / `FORGE_HEALTH_KEYS` | `Forge__Health__KeyId` / `Forge__Health__Keys` (`app` derives from `Forge__AppSecret`) | api |
| — | `Forge__Jwt__SigningKeys`, `Forge__Jwt__ActiveKid` | api |
| `FORGE_SESSION_IDLE_MINUTES` / `_ABSOLUTE_HOURS` | `Forge__Session__IdleMinutes` / `AbsoluteHours` | api |
| `FORGE_TRUST_PROXY`, `FORGE_ALLOWED_ORIGINS` | `Forge__Http__TrustProxy`, `Forge__Http__AllowedOrigins` + `ForwardedHeadersOptions.KnownProxies` | api |
| — | `Forge__Http__EdgeSecret` (same value as the Worker's `FORGE_EDGE_SECRET`; empty for LAN installs) | api |
| `FORGE_API_ORIGIN`, `FORGE_EDGE_SECRET`, `FORGE_API_ACCESS_CLIENT_ID` / `_SECRET` | unchanged (Worker secrets; see runbooks/https-proxies.md, option E) | web Worker |
| `FORGE_DB_POOL_MAX`, `FORGE_DB_QUERY_TIMEOUT_MS` | `Forge__Db__PoolMax`, `Forge__Db__CommandTimeoutSeconds` | api, worker |
| `FORGE_BACKUP_KEY_ID` / `_KEYS` | same, operator-only | tools |
| `SUPABASE_*`, `FORGE_IMPORT_SECRET`, `FORGE_HYPERDRIVE_ID` | Needed only during coexistence. Removed at Supabase exit | api (temporary) |
| `NEXT_PUBLIC_FORGE_MODE` | unchanged | web (build time) |

Dev: `.env` files git-ignored, plus `compose.dev.yaml`. Prod: Docker/Swarm secrets or the platform secret manager mounted as files (`Forge__AppSecret_FILE` pattern through a custom configuration provider). Validate all options at startup (`ValidateOnStart`).

### 5. Environments

| Env | Topology |
| --- | --- |
| Local | `compose.dev.yaml`: postgres + api + worker in containers, `npm run dev` on the host (rewrite to :8080), Mailpit optional for email reminders |
| CI | Testcontainers for .NET tests. Full Compose stack for Playwright E2E |
| Staging | Same Compose or Kubernetes manifests. Prod-like data volume (A10.1 synthetic) |
| Prod (single gym or small chain) | One VM: Compose with nginx + web + api + worker. Managed PG 17 (preferred) or a postgres container with off-site WAL backups |
| Prod (scale-out) | Container platform (Kubernetes, ECS, Azure Container Apps). API at 2+ replicas (then add Redis for distributed rate limiting), worker at 1–2 replicas, managed PG |

**LAN biometrics**: when Forge runs in the cloud, iDMS devices on the gym LAN are reachable only through a tunnel (Cloudflare Tunnel or WireGuard) or the iDMS cloud endpoint. When Forge runs on the gym PC, the worker uses the host network route. Document per deployment, because this is a behavior prerequisite.

### 6. CI/CD (GitHub Actions)

1. `backend.yml` (paths `apps/api/**`): restore → build (warnings as errors) → `dotnet format --verify-no-changes` → unit tests → Testcontainers integration tests → contract diff (`openapi.json`) → coverage gate (≥ 80% Domain/Application).
2. `frontend.yml`: the existing lint, typecheck, Vitest and build jobs, plus `gen:api` no-diff check.
3. `e2e.yml`: build images → Compose up → Playwright server suite + demo suite → upload traces.
4. `images.yml` (main/tags): buildx multi-arch (amd64/arm64), SBOM, Trivy, push to GHCR.
5. `deploy.yml` (manual/env-gated): run the migrator job, then rolling update api/worker/web, then smoke (`/api/v1/health`, sign-in synthetic), then auto-rollback to the previous tag on failure.
6. Keep the SHA-256 checkout step used by the current CI.

### 7. Operations

- Health: `/healthz` (liveness), `/readyz` (DB + migrations applied), `/api/v1/health` (contract).
- Logs: JSON to stdout → Loki/ELK/CloudWatch. Retention ≥ 30 days. No bodies or PII.
- Backups: managed PITR plus nightly `Forge.Tools backup create` (encrypted `FRGBKP01`) to off-site object storage. Monthly restore rehearsal (current runbook practice).
- Runbook updates: replace Supabase/Cloudflare steps in `docs/runbooks/operations.md` at Phase 8.
