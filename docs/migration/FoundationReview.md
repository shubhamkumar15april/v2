# Foundation security and performance review

Scope: the .NET foundation in `server/` (Phases 1–2), reviewed 2026-12-12. Business modules are not yet migrated, so they are **out of scope**; each module needs its own review at wave sign-off (ApiMigrationPlan §5).

## Security findings

| # | Area | Finding | Severity | Status |
| --- | --- | --- | --- | --- |
| S1 | Coexistence auth | The Supabase session check (`SupabaseAuthBridge`) is on by default in production but had no tests | High | **Fixed**: 10 unit tests against an in-process GoTrue (JWKS/ES256, refresh and cookie rotation, revoked → fail closed + clear cookies, outage → fail closed + keep cookies, HS256 via `/auth/v1/user`, tampered / `alg:none` / unknown-kid tokens rejected, concurrent requests share one refresh) plus 2 end-to-end API tests |
| S2 | JWT sessions | `forge_access` path untested | High | **Fixed**: end-to-end tests (issue, reuse, forged token replaced, revocation honoured after the recheck window, JWT + binding rejected at startup) |
| S3 | Key ring | Data Protection keys were ephemeral per process, and then stored in plain XML | Medium | **Fixed**: persisted in `forge.data_protection_keys` (EF migration with explicit grant), encrypted with AES-256-GCM under an app-secret-derived key; tested |
| S4 | Hangfire dashboard | Authorization untested; dashboard actions had no antiforgery | Medium | **Fixed**: worker host tests (anonymous 401, non-management 403, manager/owner 200); antiforgery registered. Off by default; nginx allows loopback only |
| S5 | Forwarded headers | With `TrustProxy`, `X-Forwarded-*` accepted from any source | Medium | **Fixed**: Compose pins `KnownNetworks` to the edge network; startup warning when no proxy is declared |
| S6 | Request size | Kestrel accepted 30 MB bodies; nginx allows 6 MB | Low | **Fixed**: Kestrel limit 5 MiB + 64 KiB; `Server` header removed |
| S7 | Startup config | Misconfiguration (bad keys, JWT with binding, bad proxies/origins) partly unchecked | Low | **Fixed**: FluentValidation `ForgeOptionsValidator`, `ValidateOnStart`, 10 tests |
| S8 | Rate limiting | Buckets are per process; a client can rotate fake session cookies to get fresh per-session read/write buckets; without `TrustProxy` every client shares the "direct" bucket | Medium | **Accepted (parity)**: identical to the TypeScript BFF. Revisit with Redis when the API scales out (T-10) |
| S9 | Dependencies | Vulnerable transitive packages (Newtonsoft.Json via Hangfire, Microsoft.Bcl.Cryptography) | High | **Fixed** earlier with central pins; `dotnet list package --vulnerable --include-transitive` reports none across 12 projects |
| S10 | Containers | Root user / writable filesystem | — | **Verified**: chiseled images, user `app`, read-only root filesystem with tmpfs `/tmp` (inspected on the running stack) |
| S11 | Logging | Credentials or bodies in logs | — | **Verified**: request logging logs method/path/status/time; problem details carry fixed messages; EF command logging suppressed; Npgsql errors carry SQLSTATE only |
| S12 | TLS | Compose serves HTTP only | Info | **Open by design**: TLS terminates at Caddy/Cloudflare/LB (docs/HTTPS_DEPLOYMENT.md). Production needs that layer |
| S13 | Pen test | No external penetration test of the new stack | — | **Open**: due at Phase 7 (hardening) |

## Performance (pipeline only)

`PipelinePerformanceTests`: 16 concurrent clients × 25 requests, after warm-up, in-process host against PostgreSQL 17 in Docker on the development laptop.

| Path | p50 | p95 | p99 | Budget (A10.2) |
| --- | --- | --- | --- | --- |
| Authenticated lookup (rate limit → session SQL with sliding touch → authorization → JSON) | 13–16 ms | 30–35 ms | 39–62 ms | p95 ≤ 300 ms |
| `/api/v1/health` (one `SELECT 1`) | ~3.5 ms | 9–11 ms | 10–15 ms | — |

Three consecutive measured runs. **Not yet measured:** any business query (there are none yet), the A10.1 dataset (5k members / 550k attendance rows), Supabase/Hyperdrive network latency, and container resource limits. Per-module benchmarks remain a wave exit criterion.

Known test flakiness: the performance test failed twice, before taking any measurement, while Docker image builds were saturating the machine. The exception was not captured, and 9 later runs passed. Keep an eye on it in CI; if it recurs, move it behind a `Category=Performance` filter.

## Container smoke test (evidence)

From a fresh PostgreSQL 17 volume with the Compose stack (`postgres`, `migrator`, `api`, `worker`):

- `db migrate` applied 3 migrations; `db roles` set 2 passwords; an incremental migration on an existing database also applied cleanly.
- `GET /api/v1/health` returned 200 with the contract body and BFF headers. `/healthz` and `/readyz` returned 200, and the worker's `/healthz` returned 200.
- The Hangfire server registered as `forge_jobs` and `forge-maintenance` was scheduled. The key ring was stored encrypted.
- **0 warnings and 0 errors** in api and worker logs.
- Issues the smoke run found and fixed: the tools image lacked the ASP.NET Core framework; Npgsql probed GSSAPI (missing `libgssapi_krb5`); the worker port was configured twice; Data Protection keys were ephemeral/plaintext.

Not covered: the `web` container in the stack (its image builds, but the legacy BFF needs Supabase secrets to serve), nginx in front, and TLS.
