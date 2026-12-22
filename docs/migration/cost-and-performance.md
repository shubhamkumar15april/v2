# Cost and performance

Cost drivers, hosting options and performance levers.

Sections: Cost optimization plan · Performance optimization plan.

## Cost optimization plan

> **Status (2026-12-13):** Request consolidation done (fewer Worker invocations and DB sessions). No Redis (correct). Hosting cost unchanged: nothing is deployed differently yet.

Prices are approximate public list prices as known in 2025–2026, in USD per month. **Verify them before deciding**; they change, and they vary by region and provider. The ratios and the conclusions matter more than the exact figures.

### 1. Where Forge's cost comes from

| Item | Today | Driver |
| --- | --- | --- |
| Compute | Cloudflare Workers (OpenNext): Free plan (10 ms CPU per request, daily request cap) or Paid (≈ $5 base) | Number of requests × CPU per request |
| Database | Supabase: Free (500 MB, projects pause when idle) or Pro (≈ $25) | Storage, compute size, egress |
| Connection pooling | Hyperdrive | Included with Workers |
| Edge functions | Supabase `forge-csv-preview` | Rare (imports) |
| Engineering/maintenance | One codebase (TypeScript) + SQL | People time, by far the largest real cost |

A production gym cannot run on Supabase Free (idle pausing, 500 MB), so **the realistic current cost is about $5–30 per month**.

### 2. The honest conclusion

**Moving to .NET + Docker does not reduce infrastructure cost at gym scale.** Serverless at this size is already close to the floor. The migration is justified by control, portability, removing the Workers CPU ceiling and Supabase lock-in, and long-term maintainability, not by the hosting bill.

The real savings come from **doing less work per user action**, which pays off on any platform.

### 3. Target topologies

| Option | What runs where | Approx. cost | Trade-off |
| --- | --- | --- | --- |
| **A. Stay serverless** (during migration) | Workers + Hyperdrive + Supabase Pro | $5–30 | Cheapest to operate; Workers CPU limits; Supabase lock-in |
| **B. Single VM, self-hosted PostgreSQL** (recommended for one gym or a small chain) | 1 VM (2 vCPU, 4 GB) running Compose: nginx, web, api, worker, PostgreSQL 17; nightly encrypted backups to object storage | ≈ $6–25 VM + ≈ $1–5 backups | **Lowest steady cost**; you own patching, backups and restore drills (RUNBOOK covers them) |
| C. VM + managed PostgreSQL | Same VM without the database; managed PG 17 (smallest tier) | ≈ $6–25 + $15–30 | Less database ops; roughly 2× option B |
| D. Container platform, 2+ API replicas | Managed containers + managed PG + Redis | $60–150+ | Only when one VM can't carry the load. Not needed at the A10.1 scale |

**Recommendation:** run option A while modules migrate (no new spend), then move to **option B** at the Supabase exit, sized from measured load. Move to C only if no one can own database operations.

### 4. Cost levers already identified (platform-independent)

| Lever | Saves | Status |
| --- | --- | --- |
| Member index cleanup | ~35 MB per 20k members of storage (≈ 78% of member index size), ~50% member write I/O, smaller backups | Implemented (migration) |
| Aggregated reads (overview, member workspace) | 11 fewer requests per two screen loads: fewer Worker invocations and session queries | Planned (Api C1/C2) |
| Batched biometric ingestion | ~37% fewer queries per pull | Planned (D3) |
| No Redis until multi-instance | ≈ $10–15/month managed Redis avoided | Decided |
| Hangfire on PostgreSQL (not Redis or a queue service) | No extra service | Implemented |
| Chiseled images (≈ 260 MB) | Faster pulls, less registry storage | Implemented |
| Single deployable API (modular monolith, not microservices) | One container to run and patch | Implemented |
| Keep the BFF on Workers until each module flips | No double hosting cost during most of the migration | Decided |

### 5. Estimated reduction

- **Infrastructure:** about **0–50%**, depending on the end state. Option B can replace Supabase Pro + Workers Paid (≈ $30) with ≈ $10–20; options C/D cost the same or more than today.
- **Database load and storage:** about **30–40% fewer round trips** on dashboard and member flows (estimate), and ≈ 78% less member-index storage (measured).
- **Maintenance:** neutral to higher during the migration (two backends), lower afterwards (one typed backend, fewer platform quirks).

### 6. Review addendum (2026-12-13)

- **Redis:** still not introduced. No code path needs a shared cache or distributed lock with a single API instance; Hangfire runs on PostgreSQL.
- **Highest-value cost actions, in order:** (1) apply the member index migration (storage and write I/O); (2) aggregated reads (Worker invocations and session queries); (3) make sure Supabase verifies JWTs locally (asymmetric keys), so there's no GoTrue call per request; (4) do not deploy .NET in front of production until Wave A, to avoid paying for a second hop that serves only `/health`.
- **Removed in this review:** an unused Hangfire client in the API, two unused NuGet packages and one unused npm package. These are small image and dependency savings and a smaller attack surface.

---

## Performance optimization plan

> **Status (2026-12-13):** P1 and P3 done. P2 written, not applied. P4 partly (member page refreshes once per action; conditional GET not started). P5 already true.

Targets (spec A10.2): p95 ≤ 300 ms for search and lookup, ≤ 500 ms for overview and writes, ≤ 3 s for the 30-day report, on the A10.1 dataset (5k members, 550k attendance rows).

### 1. Baseline (measured)

| Path | Result | Source |
| --- | --- | --- |
| .NET pipeline, authenticated lookup (session SQL, authorization, JSON), concurrency 16 | p50 13–16 ms · p95 30–35 ms · p99 39–62 ms | `PipelinePerformanceTests` |
| .NET `/api/v1/health` | p95 9–11 ms | same |
| Member writes (PG 17) | −50% after index cleanup | DataAndJobs D1 |
| Duplicate-phone check | 11.7 ms → 0.23 ms | DataAndJobs D2 |

Not yet measured: business queries on the A10.1 dataset (each module must benchmark at wave sign-off), Supabase/Hyperdrive network latency, and the Workers CPU budget per request in production.

### 2. Biggest levers, in order

| # | Lever | Mechanism | Expected effect |
| --- | --- | --- | --- |
| P1 | **Fewer requests per screen** | Aggregated reads for overview and member workspace (Api C1/C2) | Overview: 7 round trips → 1; member page: 6 → 1. The page's wait drops to its slowest single query instead of the slowest of 7 |
| P2 | **Cheaper writes** | Member index cleanup (D1/D2) | −50% member write time; less WAL, smaller backups |
| P3 | **No N+1 in batch flows** | Batched punch ingestion (D3) | −37% queries per biometric pull |
| P4 | **Don't refetch static lists** | Member page refreshes only the profile after actions; conditional GET (`ETag` → `304`) for plans, trainers, classes, settings | Fewer bytes and fewer list queries |
| P5 | **Keep sessions cheap** | Session validation is 1 indexed query; sliding `UPDATE` at most once per 60 s; JWT mode skips the query for 30 s windows after the Identity cutover | Already implemented |

### 3. Caching strategy

- **No shared HTTP caching of API responses.** Every response is user- and branch-specific; responses stay `private, no-store`. Caching them at nginx/CDN would risk cross-tenant leaks, so security wins.
- **In-process memory cache** (single instance) for low-churn reference data per branch (plans, trainers, branch settings), 60 s TTL, evicted on the owning module's writes. Safe because the branch id is part of the key.
- **Redis only when the API runs on more than one instance.** It is then needed for distributed rate limiting and cross-instance cache invalidation. Until then it adds cost (≈ $10–15/month managed, or ops work self-hosted) and a failure point for no measured gain. Hangfire uses PostgreSQL, not Redis.
- **Static assets:** `_next/static` is immutable and cached for a year (nginx config); the service worker caches only public assets.

### 4. Runtime settings (in place)

Server GC; chiseled images; `AsNoTracking` by default; Npgsql pooling (15, or 6 behind the Supabase session pooler on :5432) with 10 s idle and 15 s command timeouts; `statement_timeout` 30 s and `lock_timeout` 5 s per transaction; 5 MiB request cap; Hangfire for long-running work (maintenance; long biometric pulls when a module needs it).

### 5. Rules for module porting

1. Benchmark each module's top queries on the A10.1 dataset before its flag is enabled; record p95 in the tracker.
2. Keyset pagination only (no `OFFSET`) for lists that can grow.
3. Reports stream through `COPY … TO STDOUT` instead of materialising rows in memory.
4. No query inside a loop over request- or device-supplied lists.
5. Compression: enable gzip/brotli for JSON at nginx (not inside the API).

### 6. Estimated improvement

For the two busiest screens, the request count drops by 85% (13 → 2). Member writes run ~50% faster. Overall API p95 should drop **~30–50% for dashboard and member flows** and stay unchanged elsewhere. This is an estimate to confirm with production traces (OpenTelemetry) after rollout.
