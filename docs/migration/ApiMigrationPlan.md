# API migration plan

Contract: `docs/openapi.json` (129 paths, 161 operations, 71 schemas). **Policy: preserve 100%.** Any intentional change needs an ADR, a frontend change in the same PR, and a contract version note.

## 1. Strangler mechanics

```text
nginx /api/v1/* ──► Forge.Api
                      ├─ endpoint migrated + flag ON  → .NET handler
                      └─ otherwise                    → YARP catch-all (Order=int.MaxValue) → web:3000/api/v1/* (legacy Next BFF)
```

- Feature flags per module: `Forge:Migration:Modules:Billing=true` (configuration, hot-reloadable). Turning a flag off is the rollback.
- YARP forwards cookies, headers and the body untouched, adds `X-Forwarded-*`, and the Next BFF runs with `FORGE_TRUST_PROXY=true`. The correlation ID is passed through.
- **Coexistence requirement**: both backends must accept the same session. The .NET API validates `forge_session` against `forge.sessions` (sha256 lookup, same SQL as `authenticate()`). Until Identity is migrated, it also verifies the Supabase access-token cookie (`sb-<ref>-auth-token`) through Supabase JWKS/JWT secret and checks `auth_user_id`/`auth_session_id`. This preserves today's binding exactly.
- CSRF validation is identical in both backends (shared `FORGE_APP_SECRET`).

## 2. Pipeline (order matters; mirrors `dispatch.ts`)

| # | .NET component | Current equivalent |
| --- | --- | --- |
| 1 | `ForwardedHeaders` (KnownProxies = nginx) | `FORGE_TRUST_PROXY` |
| 2 | `CorrelationMiddleware` (sets `TraceIdentifier`, `X-Correlation-ID`) | `traceId` |
| 3 | `RequestGuardMiddleware`: method-override headers → 400 `method-override-forbidden`; NUL in path → 400 `invalid-path` | dispatch preamble |
| 4 | Routing (404 problem `not-found` via a fallback endpoint) | `matchRoute` |
| 5 | Route-param guard (≤128 chars, no `\0\r\n<>'"\;`) → 400 `validation-error` | dispatch |
| 6 | `RateLimiter` policies `auth` 30/min per IP, `write` 60/min, `read` 180/min per session-hash or IP → 429 `rate-limit-exceeded` + `Retry-After`. `/health` exempt | `burstThrottle` |
| 7 | `OriginCsrfFilter` (writes, except `/webhooks/*`) | `validateCsrfRequest` |
| 8 | Authentication: cookie JWT → session check; no cookie on non-public → 401 `unauthenticated` without touching the DB | `hasValidSessionCookie` |
| 9 | Anonymous `GET /session` fast path (mint CSRF, no DB) | dispatch |
| 10 | `MustChangePasswordFilter` (allow `/session`, `/auth/logout`, `/auth/change-password`, `/health`) → 403 `password-change-required` | `authorize` |
| 11 | Authorization policy by role group → 403 | `route.access` |
| 12 | Endpoint filters: `IfMatchFilter`, `IdempotencyFilter`, validation | `matchVersion`, `idempotent` |
| 13 | `ForgeExceptionHandler`: SQLSTATE mapping, 500 `internal-error`, DB down → 503 `service-unavailable`; log route + SQLSTATE only | `problemFor` |
| 14 | Response headers: `Cache-Control: private, no-store, no-cache, must-revalidate`, `Pragma: no-cache`, `nosniff` | `makeContext` |

## 3. Endpoint mapping conventions

| Current | .NET |
| --- | --- |
| `{ method: "GET", path: "/members/{id}", access: staff, handler }` | `group.MapGet("/members/{id}", Handler).RequireAuthorization(Policies.Staff).WithName("GetMember")` |
| `access: "public"` | `.AllowAnonymous()` |
| `access: "session"` | `.RequireAuthorization(Policies.Session)` |
| `created(context, "/members/x", body)` | `TypedResults.Created("/api/v1/members/x", body)` |
| `context.respond(null, 204)` | `TypedResults.NoContent()` |
| `etag(context, version)` | `httpContext.Response.Headers.ETag = $"\"{version}\""` |
| CSV/stream responses | `Results.Stream` with `text/csv; charset=utf-8` + `Content-Disposition` (same filenames) |
| Problem helpers (`invalid`, `missing`, `conflict`, `forbidden`) | `throw new ForgeProblem(status, code, detail)` → handled centrally |

**OpenAPI fidelity**: operation IDs, schema names (`SessionResponseDto`, `ProblemDetails`, …), nullable and union types (`integer | string` for money inputs) are kept through document transformers. CI step: generate `openapi.json` at build time (`Microsoft.Extensions.ApiDescription.Server`), normalize it, and diff it against `docs/openapi.json`.

## 4. JSON serialization rules

- `System.Text.Json` web defaults (camelCase). `UnmappedMemberHandling.Disallow` → 422 with the current message.
- **Value types must match current responses per field.** Today some `bigint`/`numeric`/`date` values are strings (pg parsers) and others are numbers (`Number(...)`). The golden-snapshot suite records the JSON **type** of every field. Custom converters (`LongAsStringConverter`, `LocalDateConverter yyyy-MM-dd`) are applied per DTO property to reproduce it.
- Timestamps: ISO 8601 UTC with `Z` and millisecond precision, as JS `toISOString()` produces. Use a NodaTime `Instant` converter with the pattern `uuuu-MM-ddTHH:mm:ss.fffZ`.
- Null handling: emit `null` (not omitted) where current responses include null keys.

## 5. Parity verification

1. **Backend-agnostic API suite** (`Forge.Contract.Tests`, xUnit, `HttpClient` with a configurable base URL): one scenario per operation and role, covering happy and failure paths. It is first run against the **Next BFF** to freeze expectations, then against .NET.
2. **Golden snapshots**: status, selected headers, body with volatile fields masked (ids, timestamps, traceId).
3. **Shadow traffic** (optional, staging): nginx `mirror` of read-only GETs to .NET and a diff report.
4. **Existing Playwright E2E** against the Compose stack.
5. **Exit criterion per module**: 100% of its operations pass parity, E2E is green, p95 is within budget, the flag has been ON in staging for at least 1 week with no new error codes.

## 6. Migration waves (order by risk and dependency)

| Wave | Modules | Ops | Reason for order |
| --- | --- | --- | --- |
| A | Health, Reports, Insights/overview (read), announcements, branches (read), audit (read) | ~12 | Read-only. Proves the pipeline, auth coexistence and JSON fidelity |
| B | Plans/Trainers/Renewals, Classes, Operations (inventory, assets, maintenance, expenses, check-ins), Leads | ~50 | CRUD with ETag and append-only; moderate risk |
| C | Members, Memberships (enrollment), Portal | ~30 | Core lifecycle; depends on wave-B patterns |
| D | Billing | 9 | Money. Needs idempotency, locks and reconciliation proven |
| E | Privacy, Imports | 10 | Irreversible operations, plus importer role and CSV |
| F | Biometrics, Integrations | 27 | Crypto compatibility, outbound and inbound HTTP |
| G | Accounts/Organization writes, Identity, MFA | ~32 | Session issuance moves to .NET last; enables the Supabase Auth exit |

## 7. Justified improvements (opt-in, after parity, separately versioned)

- `Problem.type` base URI `https://forge.invalid/problems/` could become a real documentation URL. This is cosmetic, so defer it.
- Bearer JWT for future native or mobile clients (same issuer) with no browser impact.
- `ETag` on more GET resources for conditional requests (additive).
