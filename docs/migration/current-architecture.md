# Current architecture

The running system (Next.js BFF + Supabase) as the behavioural source of truth, and its data flows.

Sections: Current architecture (as-is baseline for the .NET migration) · Data flow analysis.

## Current architecture (as-is baseline for the .NET migration)

> **Status (2026-12-13):** Accurate description of the running system. §3 is the binding list of contracts a port must reproduce.

Snapshot of commit `55adb83` (Dec 2026). This is the **behavioral source of truth** for the migration. Where this document and the code disagree, the code wins, and this document should be corrected.

### 1. Shape of the system

| Aspect | Current state |
| --- | --- |
| Deployables | **One** Next.js 16.4.6 app (`apps/web/`) serving UI + JSON BFF `/api/v1` (161 operations, 129 paths), plus one Supabase Edge Function (`forge-csv-preview`) |
| Backend language | TypeScript on Node 24 (`apps/web/src/server`, ~9.5k LOC) |
| Data | Supabase PostgreSQL (local config: PG 17), private schema `forge`, ~60 tables, 14 PL/pgSQL routines, 12 migrations |
| Auth | Supabase Auth (GoTrue) verifies passwords (bcrypt). Forge issues its own opaque session cookie + CSRF + Owner TOTP MFA |
| Scheduling | `pg_cron` job `forge-maintenance` every 15 min → `forge.run_maintenance()` |
| Queues | None. DB tables act as work queues: `reminder_jobs`, `auth_erasure_tasks`, `payment_webhook_events` |
| Cache | None (no Redis). In-memory per-instance burst rate limiter, plus DB-backed login throttle (`auth_throttles`) |
| Hosting | Cloudflare Workers via OpenNext + Hyperdrive, or Node behind Caddy/nginx/Cloudflare Tunnel |
| Frontend | Next.js App Router + React 19 + Tailwind 4, PWA service worker, demo mode with an in-browser store |
| History | An ASP.NET Core 10 / EF Core / NodaTime backend existed until commit `2a41243` (`server/Forge.sln`, 92 C# files). It was replaced in `f5c50ed` and is **recoverable from git** as a reference |

### 2. Request flow

```text
Browser ─ same-origin fetch (cookies: forge_session, forge_csrf, sb-* Supabase auth; header X-CSRF-TOKEN)
  └─► Next.js route  app/api/v1/[...path]/route.ts  (runtime nodejs)
        └─► apps/web/src/server/api/dispatch.ts
              1. reject method-override headers, NUL/unsafe path params (>128 chars or <>'"\;)
              2. match route (method + segment count, most-literal wins)
              3. burst rate limit per minute: auth 30 per IP · write 60 · read 180 per session hash or IP
              4. Origin/Referer + CSRF check (all writes; public /webhooks/* exempt, HMAC instead)
              5. 401 if non-public and no forge_session cookie (no DB touched)
              6. withDatabase(): one pooled connection per request
              7. authenticate(): sha256(cookie) → forge.sessions JOIN users JOIN user_branches,
                 + Supabase auth claims must match (auth_user_id, auth_session_id),
                 sliding idle expiry (30 min default) capped by absolute (12 h default), touched every 60 s
              8. mustChangePassword gate → role gate (route.access)
              9. handler → JSON or problem+json, X-Correlation-ID, Cache-Control private no-store
```

### 3. Cross-cutting contracts the new backend must reproduce byte-for-byte

| Concern | Current behavior | Where |
| --- | --- | --- |
| Error format | RFC 7807 `application/problem+json`: `type=https://forge.invalid/problems/{code}`, `title`=HTTP reason, `status`, `detail`, `instance`=path, `traceId` | `apps/web/src/server/api/problem.ts`, `dispatch.ts` |
| SQLSTATE mapping | `23505`→409 conflict, `23P01`→409 conflict, `23514/22001/22007/22021`→422 validation-error, otherwise 500 | `dispatch.ts` |
| Correlation | `X-Correlation-ID` response header = `traceId` | `context.ts` |
| Session cookie | `forge_session`: 43-char base64url token, stored as sha256 hex in `forge.sessions.id`. HttpOnly, SameSite=Lax, Secure on HTTPS/proxy | `identity/session.ts`, `context.ts` |
| CSRF | Cookie `forge_csrf` (raw 43-char token). Client sends `X-CSRF-TOKEN` = HMAC-SHA256(`FORGE_APP_SECRET`, `"csrf:"+raw`) base64url. Token minted by `GET /session` | `identity/session.ts` |
| Origin check | Writes must come from the same origin or `FORGE_ALLOWED_ORIGINS`. `FORGE_TRUST_PROXY` enables `X-Forwarded-Proto/Host` | `identity/session.ts` |
| Idempotency | `Idempotency-Key` header (≤128 chars) required on money and enrollment writes. Scope `(branch,user,key)`, fingerprint = sha256(method\|path\|canonical JSON), 24 h replay, 409 `idempotency-conflict` on mismatch | `services/idempotency.ts` |
| Optimistic concurrency | `ETag: "<version>"`. Writes require `If-Match` (428 if missing, 412 if stale) | `context.ts` (`etag`, `matchVersion`) |
| Pagination | Keyset with `?cursor=`; cursor = base64url(JSON) + "." + HMAC signature; response `{ items, nextCursor }` | `apps/web/src/server/api/pagination.ts` |
| Created | 201 with `Location: /api/v1/...` | `context.ts` |
| Audit | `forge.audit_events` row in the same transaction; no PII in metadata | `services/audit.ts` |
| Number and date types | `pg` returns `date`, `int8`, `numeric` as **strings**; some handlers convert with `Number()`. Money request fields accept integer **or** string | `platform/postgres.ts`, OpenAPI |
| JSON input | `json()`: Content-Type must be JSON (415), ≤ 256 KB (413), malformed or `__proto__`/NUL → 400 "Malformed JSON body.", depth ≤ 16 and ≤ 2,500 nodes (422), must be an object (422). **Unknown properties are ignored**; each field is read with `string/optional/integer/choice/day/instant` and its own message | `apps/web/src/server/api/input.ts` |

### 4. Authentication and authorization

- **Roles**: `owner`, `manager`, `reception`, `trainer`, `member`. Groups: `owners`, `management`, `desk`, `staff` (`apps/web/src/server/domain/access.ts`). Each route declares `access` as `"public"`, `"session"`, or a role array.
- **Password policy**: 12–256 chars, small embedded breached list. Passwords over 72 UTF-8 bytes, or starting with `forge-h:`, are sent to Supabase as `forge-h:` + base64url(sha384(pw)) (**bcrypt input boundary — must be reproduced when verifying migrated hashes**).
- **Setup**: single-use 24 h setup token (operator script) → `/setup` creates first branch + Owner.
- **MFA**: Owner TOTP (6 digits, 30 s, ±1 step), secrets AES-256-GCM `"{keyId}.{base64url(nonce|tag|ct)}"` with AAD `forge-mfa:{userId}`, keyring `FORGE_MFA_KEYS` (`keyId=app` = `FORGE_APP_SECRET`). Hashed single-use recovery codes. Owner step-up for sensitive operations (`verifyOwnerStepUp`).
- **Admin resets** set `must_change_password`, rotate the security stamp, and revoke sessions in one transaction.
- **Branch**: session carries `active_branch_id`. Every query is branch-scoped. Branch switch changes the active branch.

### 5. Data and scheduled processing

- `forge.run_maintenance()` (every 15 min): `run_membership_lifecycle()` (activate, freeze/resume, cancel, expire by branch-local gym day, appending `membership_events`) then per-branch `reconcile_ledgers()` when dirty, checkpointed in `job_checkpoints` and recorded in `job_runs`/`reconciliation_incidents`.
- **Invariants live in the database**: CHECK/EXCLUDE constraints (`btree_gist`), append-only grants (UPDATE/DELETE revoked from `forge_runtime` on ledgers), trigram search indexes, advisory locks for payment and owner-count serialization.
- **Roles**: `forge_runtime` (app), `forge_importer` (edge function; preview only), admin URI (migrations, setup, backup).

### 6. External integrations

| Integration | Direction | Mechanism |
| --- | --- | --- |
| Supabase Auth | out | `@supabase/supabase-js` admin + password clients, `sb-*` cookies |
| Supabase Edge Function `forge-csv-preview` | out | HMAC `X-Forge-Signature` over `branch:actor:time` (60 s), streams ≤ 5 MiB CSV |
| TimeWatch iDMS (biometrics) | out | HTTP JSON API (GetDeviceList, SyncTime, PullLogs, GetCommands, Add/Delete/GetUser, GetPunchData). LAN HTTP allowed when enabled. API key AES-GCM `frg_bio1`/`frg_bio2` with HKDF-like key `HMAC(app secret, "forge:m5:biometric-idms-key:v1")` |
| Payments (Razorpay only) | in | `POST /webhooks/payments/{branchId}`, HMAC verified via `X-Razorpay-Signature` over the raw body; event id derived from the signed body (`event:entityId`); one payment per Razorpay payment id |
| Messaging (SMS, WhatsApp, email) | out | Generic HTTPS endpoint per branch connector, `X-Forge-Signature: sha256=…`, queue `reminder_jobs` with exponential backoff, opt-in `messaging_consents` |
| Accounting | out (file) | Reports `monthly_accounts` and `day_book` as CSV (since 2026-12-24) |
| All outbound | — | `platform/outbound-security.ts`: DNS-resolved SSRF guard, private-LAN allowlist, bounded JSON reads, secret redaction |

### 7. Operations tooling

- `apps/web/scripts/supabase-setup.mjs`: configures roles and prints the setup token.
- `apps/web/scripts/backup.mjs`: `pg_dump` wrapped in an `FRGBKP01` AES-256-GCM envelope with a keyring; separate privacy tombstone backup; restore replays tombstones (`infra/supabase/recovery/replay-tombstones.sql`).
- `apps/web/scripts/cloudflare.mjs`: build, verify and deploy the Worker.
- CI: lint, typecheck, Vitest, Cloudflare bundle, `NEXT_PUBLIC_*` secret scan, Playwright on a local Supabase (server mode) and on the demo build.

### 8. Test assets usable as a migration safety net

- `apps/web/e2e/m2-server.spec.ts`, `m3-operations.spec.ts`: browser workflows against a live backend. They are **backend-agnostic**, so they can run against .NET unchanged.
- `apps/web/tests/{unit,integration}/server/*`: security, penetration, pagination, biometrics and integrations suites. They express the expected behavior that the .NET xUnit tests must restate.
- `packages/api-contract/openapi.json` plus `api-contract.test.ts`: the HTTP contract.

---

## Data flow analysis

> **Status (2026-12-13):** F1, F2, F4, F7 fixed (workspace reads, batched ingestion, merged member-page loading). F5 fixed by a migration that is **not applied**. F3 (no client cache) and F6 (GoTrue calls on HS256 projects; operator setting) open.

_Date: 2026-12-13. Hop and query counts come from reading the code paths named below._

### 1. Flow today (production)

```text
Browser (React page, useSession().apiFetch)
  └─ HTTPS ─► Cloudflare Worker: Next.js route /api/v1/[...path]          (1 Worker invocation per request)
                ├─ dispatch(): guards → in-memory burst limit → CSRF → session-cookie check
                ├─ Supabase getClaims()                                    (local JWKS check, OR a network call to GoTrue
                │                                                           per request if the project signs with HS256)
                ├─ Hyperdrive ─► Supabase PostgreSQL: session query        (+ sliding UPDATE at most every 60 s)
                └─ feature handler ─► PostgreSQL: 1–N queries (some call PL/pgSQL: reconcile_member, member_access_status)
Supabase pg_cron (every 15 min) ─► forge.run_maintenance()
Supabase Edge Function forge-csv-preview ◄─ BFF (CSV imports only)
Payment providers ─► /api/v1/webhooks/payments/{branchId}
BFF ─► TimeWatch iDMS / messaging providers (SSRF-guarded fetch)
```

**Per authenticated request:** 1 Worker invocation, 1 claims verification, 1 session query, plus the operation's queries.

### 2. Flow during coexistence (if .NET is deployed in front)

```text
Browser ─► nginx ─► Forge.Api (.NET)
                      ├─ migrated module: pipeline → Application → Infrastructure (EF/Npgsql) ─► PostgreSQL
                      └─ not migrated: YARP ─► Next.js BFF (same pipeline again) ─► PostgreSQL
Forge.Worker (Hangfire) ─► PostgreSQL (forge_jobs) ─► forge.run_maintenance()      [disabled by default]
Redis: none
```

| Path | Hops | Pipelines run | Assessment |
| --- | --- | --- | --- |
| Migrated operation | browser → nginx → API → DB | 1 | Simplest possible shape |
| Proxied operation | browser → nginx → API → YARP → BFF → DB | 2 (the .NET request guards, then the full BFF pipeline) | **Worst case:** extra hop and duplicate guard work. Acceptable only while modules are actively moving |

**Recommendation:** do not put .NET in front of production until Wave A (reports, insights, announcements, branches read) is ported. Today it would add a hop to 160 of 161 operations to serve `/health`.

### 3. Layering inside .NET: unnecessary layers?

| Layer | Work it does today | Verdict |
| --- | --- | --- |
| Api (endpoint → use case) | Health endpoint calls `GetHealth` use case | Thin, fine |
| Application | `GetHealth`, input readers, abstractions | Thin. **Rule:** query-only operations (reports, lists) may call one Infrastructure query service directly; no repository + mapper chains |
| Domain | Calendar, roles, money, password policy | Will hold aggregates for write-heavy contexts (billing, memberships) only |
| Infrastructure | DB, crypto, security, jobs | Where the code is |

**Do not add:** generic repositories over EF, AutoMapper, MediatR, separate read/write models per module, or DTO ↔ entity ↔ view-model triple mapping. Reads project SQL/LINQ straight into the response DTO, which is **one mapping**.

### 4. Inefficiencies found

| # | Issue | Where | Cost |
| --- | --- | --- | --- |
| F1 | Overview screen fires **7 requests** on load | `app/(operations)/overview/page.tsx:162-195` | 7 Worker invocations, 7 claims checks, 7 session queries per dashboard view |
| F2 | Member page fires **6 requests** on mount (manager); after each action it refetches static trainers + plans | `app/(operations)/members/[id]/page.tsx:141-236` | 6 → 3 on every action |
| F3 | No client-side request cache: plans, trainers and branches are refetched across screens | all pages (`apiFetch` is imperative) | Repeated identical reads |
| F4 | Biometric punch ingestion: 5–7 queries per punch | `apps/web/src/server/features/biometrics.ts:848-946` | About 1,280 queries per 200 punches |
| F5 | Duplicate-phone check scans a trigram index | `members.ts:124-131` | 11.7 ms; fixed by migration 20261213000100 (not yet applied) |
| F6 | Claims verification may call GoTrue over the network on every request | `platform/supabase-auth.ts` (getClaims falls back to `/auth/v1/user` for HS256 tokens) | Network latency on every API call. Check the project's JWT signing keys; asymmetric keys verify locally |
| F7 | Member page has two copies of its load logic | `loadProfile` vs the mount effect | Maintenance risk, not runtime cost |

No circular dependencies, and no service-to-service chains deeper than feature → shared helper → PL/pgSQL.

### 5. Target flow (simplest that keeps the guarantees)

```text
Browser ─► (TanStack Query cache: dedupes and caches reference data for 60 s)
        ─► 1 aggregated request per screen (overview/workspace, members/{id}/workspace)
        ─► one API pipeline (BFF now, .NET per module later)
        ─► 1 session check (local JWKS verify; JWT window after the Identity cutover)
        ─► 1–3 set-based queries (no loops), PL/pgSQL for invariants
        ─► Hangfire only for work longer than a request (maintenance, big imports, provider retries)
```

| Measure | Today | Target |
| --- | --- | --- |
| Requests per overview load | 7 | 1 |
| Requests per member-page mount | 6 | 1 (+0 after actions for static lists) |
| Session queries per overview load | 7 | 1 |
| Queries per 200-punch import | ~1,280 | ~800 |
| Network calls to GoTrue per request | 0–1 | 0 |
| Components on the request path (end state) | Worker + Hyperdrive + Supabase Auth + Supabase DB | nginx + API + PostgreSQL |

### 6. Actions (in Roadmap order)

1. Apply the member index migration (F5).
2. Verify the Supabase JWT signing mode; switch to asymmetric keys if it's HS256 (F6).
3. Aggregated reads for overview and member workspace (F1, F2).
4. Introduce TanStack Query (or SWR) in `session-context` for GETs and invalidate on writes (F3).
5. Batch punch ingestion (F4).
6. Merge the member page's duplicate load logic (F7).
