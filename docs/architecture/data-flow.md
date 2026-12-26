# Data flow

How a request moves through Forge, in short sequences. Names are real classes and files.

- **No label:** live today.
- **Target:** built, but off by default.
- **[Planned](#planned-not-built-yet):** decided or proposed, not built yet.

## Request routing

```mermaid
flowchart LR
  B[Browser] --> P{Where is it hosted?}
  P -->|production today| N[Next.js on Cloudflare Workers]
  P -->|target: FORGE_API_ORIGIN set| E[Worker edge gate] -->|Tunnel + Access| A
  P -->|self-hosted, Docker| X[nginx]
  X -->|/api/v1/*| A[Forge.Api .NET]
  X -->|pages, /_next| N
  A -->|operation in an enabled module| M[Module endpoint]
  A -->|anything else| Y[YARP LegacyBffProxy] --> N
  N -->|/api/v1/*| D[dispatch.ts → server/features] --> PG[(PostgreSQL)]
  M --> PG
```

## Frontend

```
Browser → app/<route>/page.tsx → modules/<m>/screens → modules/<m>/api/*.ts → useSession().apiFetch → /api/v1
```

- `apiFetch` adds the session cookie, `X-CSRF-TOKEN`, and `If-Match` / `Idempotency-Key` when asked. Types come from `@/generated/api-schema`.
- Demo mode: `screen → useDemoStore()` (sessionStorage, no network).
- Read cache (`shared/api/read-cache.ts`): `GET → in memory and under 10 s old? → copy returned, no request`. Otherwise an identical GET already in flight is shared, and only then does the request go out.
  - Any write clears it in every tab of that browser (BroadcastChannel). So do sign-in, sign-out and a branch switch. A read that started before a write is never stored.
  - Memory only, at most 150 entries, never session, auth, setup or health paths. `apiFetch(path, { fresh: true })` skips it.
- Section reads (`shared/api/use-api-read.ts`): `useApiRead(key, read)` and `useApiPages` load one screen section each. A `null` key sends nothing, a key is read once, late answers are ignored, and `ReadSection` shows that section's loading and error state. Rules and measurements: [loading-strategy.md](loading-strategy.md).
- Session identity (`shared/auth/session-identity.ts`): the active branch is on the server session, shared by every tab. After sign-in, a branch switch or an MFA challenge, `apiFetch` posts `session-changed` on BroadcastChannel `forge.session`; every other tab re-reads `/api/v1/session` and, if the branch or user differ from what it shows, reloads (a detail page goes back to its list) instead of writing into the new branch (architecture review AR-01). If the page holds typed input, it shows a banner instead and keeps the input. Every read and write except `/auth/*` and `/session` carries `X-Forge-Branch`, the branch the screen was loaded for; both backends answer `409 branch-changed` when it is not the session's branch (BFF `server/api/branch-guard.ts`, .NET `Pipeline/BranchGuard.cs`). The header is optional for other clients. A module that calls `fetch` itself (the CSV preview) sends `BRANCH_HEADER` too.
- Branch details: the active branch's name, currency and time zone come with `GET /session`, so no screen waits for them or guesses. Its address and UPI payee come from `GET /branches`; `useBranchProfile().details` says whether they are loading, ready or failed, and a screen must not show "not set" before "ready". Member and staff counts are read with `GET /branches?counts=true` when the branch menu or Settings › Branches opens.
- Dates and money typed at the desk: default days come from `useBranchToday()` (the branch zone, never the UTC day), and amounts convert with `shared/lib/money.ts` (the currency's ISO 4217 exponent, never a fixed 100). Money inputs take `step`/`min` from `minorUnitStep(currency)`, never `"0.01"`.

## Backend (.NET, `Forge.Api`)

```
Request → CorrelationMiddleware → Serilog request log → ExceptionHandler → RequestGuardMiddleware → Routing
  → ForgeEndpointPipelineMiddleware → Authorization (ForgeAccess) → Endpoint → Use case → Store → ISqlExecutor → PostgreSQL
```

| Layer | Folder | Job |
| --- | --- | --- |
| Endpoint | `Endpoints/` | Read the request (`JsonBody.ReadAsync`, query, `If-Match`), call one use case, then set the status, `Location` and `ETag`. No SQL. |
| Use case | `Application/<Feature>/` | Validation (`Input.*`, BFF messages and order), transaction, audit, idempotency, versions. No ASP.NET or SQL. |
| Domain | `Domain/` | Pure rules and constants (logic ported from PL/pgSQL). No I/O. |
| Store | `Infrastructure/` | BFF SQL verbatim through `ISqlExecutor`, always filtered by `branch_id`. |

`Forge.UnitTests` (`Architecture/LayeringTests`) enforces these layers. The reference module is `Forge.Modules.Operations`.

## Legacy BFF (Next.js, production today)

```
/api/v1/[...path]/route.ts → dispatch.ts (guards, rate limit, CSRF, auth, roles) → server/features/<x>.ts → postgres.ts → PostgreSQL
```

- From the .NET front door, operations not yet ported take the same path: `Forge.Api → YARP LegacyBffProxy → Next.js /api/v1`, keeping the original `Host`.
- `Forge:Migration:Modules:<Name>` decides which side serves an operation.

## Edge (Target)

```
Browser → Worker (worker/index.mjs) → api-gate.ts (path, known operation, CSRF pre-check, session cookie, 256 KB) → Cloudflare Access + X-Forge-Edge
  → Tunnel → Forge.Api EdgeGuardMiddleware → … ;  pages and assets → OpenNext handler
```

- Rejected calls are answered by the Worker with the API's own problem codes, so they never use API CPU or a database connection.
- The edge only filters. The API still runs every check below. A request the API sends back to its legacy BFF carries the edge secret, so the Worker serves it locally instead of looping.
- Off until `FORGE_API_ORIGIN` is set. Setup and the full layer table: [runbooks/https-proxies.md](../runbooks/https-proxies.md), option E.

## Security

Order of the checks in `dispatch.ts`, mirrored by `RequestGuardMiddleware` and `ForgeEndpointPipelineMiddleware`:

```
Request → method-override / path guard → path-parameter guard → burst rate limit (429) → CSRF (Origin + double-submit token, writes only)
  → session cookie present (401) → authenticate forge_session → password-change gate (403) → role group (403) → Endpoint → branch-scoped SQL
```

## Read

```
GET → Endpoint → Use case (QueryValues.Allow, Input.Limit, keyset cursor decode) → Store SELECT … WHERE branch_id → record → JSON (+ ETag) → apiFetch
```

- Lists page with signed keyset cursors (`IKeysetCursorCodec`). A cursor reused with different filters gets 400.

## Write

```mermaid
sequenceDiagram
  participant E as Endpoint
  participant U as Use case
  participant S as Store
  participant DB as PostgreSQL
  E->>U: JSON body, If-Match / Idempotency-Key
  U->>U: Input.* validation (BFF order and messages)
  U->>DB: IUnitOfWork.InTransactionAsync (BEGIN)
  U->>S: load row FOR UPDATE (branch-scoped)
  U->>U: EntityVersion.Match → domain rules
  U->>S: INSERT / UPDATE (version + 1)
  U->>DB: IAuditWriter row (same transaction)
  U->>DB: COMMIT
  U-->>E: record
  E-->>E: 201 + Location / 200, ETag
```

- Money and enrollment writes run inside `IIdempotencyService`: the same key with the same body replays the stored response, and a different body gets 409.
- Ledgers are append-only: corrections are void, refund or reallocation rows.

## Background

```
Today:    pg_cron (*/15) → forge.run_maintenance() → membership lifecycle, ledger reconciliation, expiry clean-up
Target:   Forge.Worker → Hangfire MaintenanceJob (*/15, UTC) → advisory lock → IMaintenanceTask steps in C#:
            MembershipLifecycleTask → LedgerReconciliationTask → ExpiryCleanupTask (no database function)
Reminders: POST /integrations/reminders → forge.reminder_jobs → POST /integrations/reminders/dispatch (manual, BFF) → SSRF guard → messaging provider
Pay now: POST /invoices/{id}/online-payment → api.razorpay.com (payment link) → screen checks the same operation → ledger
Webhooks: payment provider → POST /webhooks/payments/{branchId} → HMAC signature check → forge.payment_webhook_events
```

## Errors

```
Problem.Invalid / Missing / Conflict, or a SQL error → ForgeExceptionHandler (SQLSTATE → 409 / 422 / 503 / 500)
  → problem+json { type, title, status, detail, instance, traceId } + X-Correlation-ID → apiFetch → ApiProblemError → screen shows detail
```

- The BFF does the same in `problemFor()` in `dispatch.ts`. Problem `type` codes are part of the contract.

## Observability

```
Forge.Api / Forge.Worker → Serilog + OpenTelemetry (traces sampled, metrics, logs) → OTLP (when OTEL_EXPORTER_OTLP_ENDPOINT is set)
  → Grafana Cloud → infra/observability dashboards + alerts
```

- No request bodies, credentials or health probes are recorded. `X-Correlation-ID` links a user-visible error to its logs.

## Planned (not built yet)

These flows are left open on purpose. Each line names its source; update this section when one ships.

```mermaid
flowchart LR
  B[Browser] --> CF[Cloudflare: static export]
  CF -->|/api/*| W[worker/ edge, built] --> T[Cloudflare Tunnel] --> A[Forge.Api]
  A --> PG[(PostgreSQL 17, self-hosted)]
  A -.->|after commit| H[Forge.Worker / Hangfire] -.-> E[External providers]
  B -.->|TUS upload / signed playback| BS[Bunny Stream]
```

```
Static mode (ADR 0005):  FORGE_RENDER_MODE=static → output: "export" + Workers static assets, same worker/ edge in front
Jobs (target-architecture): Use case → domain event → enqueue Hangfire job after COMMIT → job handler → SSRF guard → provider
Outbox (spec, M5 only):  Use case → outbox row (same transaction) → dispatcher → job handler (deduplicates) → provider
PL/pgSQL drop (ADR 0004): C# ports done and parity-tested → flags on + Hangfire live → infra/supabase/pending/*.sql moved into migrations
More jobs (tracker):     reminder sending, auth erasure, biometric sync → Forge.Worker
Media (ADR 0007):        Browser → Forge.Api (create video, sign TUS upload) → Bunny Stream; playback → signed, expiring URL
Database (ADR 0003):     Forge.Api / Forge.Worker → self-hosted PostgreSQL 17 (Supabase retired)
Decommission:            YARP LegacyBffProxy and apps/web/src/server removed once every module is ported
```

- The outbox is introduced only when a provider integration is approved. Delivery is at-least-once, so every consumer must deduplicate (spec, "External effects").
- Never send email, SMS or provider requests inside a database transaction.

## Rules that keep the flow

- **Web:** screens never write `/api/v1` URLs. Calls live in `modules/<m>/api/` (or `shared/api/` for shared code such as the app shell and preferences), enforced by ESLint boundaries and the `scripts/check-data-flow.mjs` ratchet, which scans module screens and components plus `src/shared` and `src/app` (`--update` lowers the baseline).
- **Bulk writes:** one statement per table for a list (`unnest`), never a statement per item; audit rows for a list go through `auditMany()` (BFF) or the unit of work's single save (.NET).
- **Contract:** response records are named in `ContractSchemaNames` and must match `packages/api-contract/openapi.json` (`ContractDiffTests`). The API tests also compare every real answer with it (`ResponseContract.cs`), and so do the BFF database tests. Timestamps go through `JsTimestamp.Format`.
- **Porting an operation:** contract schema → store (BFF SQL) → use case → endpoint → xUnit restating the BFF tests → web `api/` file → enable the module flag. Details: [apps/api/README.md](../../apps/api/README.md), "Porting a BFF module to .NET".
