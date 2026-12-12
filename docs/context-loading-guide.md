# Context-loading guide for future sessions

Prioritized list of what to load, and how to find things cheaply.

## 1. Most critical modules (break these, break Forge)

1. `client/src/server/api/dispatch.ts` — every API request: rate limit, CSRF, auth, role check, error mapping.
2. `client/src/server/features/identity/session.ts` (+ `credentials.ts`, `mfa.ts`) — sessions, CSRF, throttling, MFA.
3. `client/src/server/platform/postgres.ts` — connection pool/Hyperdrive, transactions (SAVEPOINT nesting), timeouts.
4. `client/src/server/features/billing.ts` + `services/idempotency.ts` — money paths, append-only ledgers.
5. `client/src/server/features/memberships.ts` + migration `…0400_membership_lifecycle.sql` — membership state machine.
6. `supabase/migrations/20261207000100_forge_schema.sql` — table definitions, constraints, grants.
7. `client/src/lib/auth/session-context.tsx` — every server-mode page's data access.

## 2. Most frequently referenced code

`server/api/context.ts`, `server/api/problem.ts`, `server/api/input.ts`, `server/domain/access.ts`, `server/services/audit.ts`, `components/ui/*`, `components/layout/page-header.tsx`, `lib/auth/session-context.tsx`, `demo/demo-store.tsx`.

## 3. Files worth loading first (cheap, high value)

| Order | File | Why | Size |
| --- | --- | --- | --- |
| 1 | `CLAUDE.md` | Repo guide | small |
| 2 | `docs/ARCHITECTURE.md` | Layers, request lifecycle, flows | small |
| 3 | `client/src/server/api/registry.ts` | Map of all feature modules | 41 lines |
| 4 | `client/src/server/api/context.ts` | Route/Context types, ETag helpers | 87 lines |
| 5 | `client/src/server/domain/access.ts` | Roles and role groups | 23 lines |
| 6 | the one feature file you are changing | Its SQL, validation, routes (routes array at bottom) | 100–1200 lines |

## 4. Files to avoid reading whole

| File | Instead |
| --- | --- |
| `client/src/lib/api/schema.d.ts` (4.9k, generated) | grep the path or schema name |
| `docs/openapi.json` (5.1k) | `grep -n '"/members/{id}"' docs/openapi.json` then read ~60 lines |
| `docs/FORGE_SPEC.md` (2.8k) | grep by requirement ID (`FR-PAY-02`, `AC-113`, `D-25`) |
| `docs/REQUIREMENT_TRACEABILITY_MATRIX.md`, `STATUS.md`, `DECISIONS.md` | grep by ID; much of it describes the removed .NET backend |
| Large pages/components (`members/[id]/page.tsx` 1.8k, `member-workspace-panels.tsx` 2.3k, `app-shell.tsx` 1.6k, `settings-hub.tsx` 1.5k, `demo-store.tsx` 1.3k) | grep for the function/section, read a range |
| `client/node_modules`, `.next*`, `.open-next`, `test-results` | never, except `node_modules/next/dist/docs/` for Next 16 API questions |

## 5. Retrieval strategy

- **Find an endpoint's implementation:** `grep -rn 'path: "/payments/{id}/refunds"' client/src/server/features` → read the handler above the routes array.
- **List all endpoints of a domain:** `grep -oE 'method: "[A-Z]+", path: "[^"]+", access: [a-zA-Z"]+' client/src/server/features/<file>.ts`.
- **Find which page calls an endpoint:** `grep -rn "apiFetch(.*/renewals" client/src/app client/src/components`.
- **Find a table's schema:** `grep -nE "(CREATE|ALTER) TABLE (IF NOT EXISTS )?(forge\.)?<name>\b" supabase/migrations/*.sql` — migrations mostly set `search_path TO forge` and omit the prefix; later migrations alter earlier ones, so check all hits.
- **Find a DB routine:** `grep -n "FUNCTION forge.<name>" supabase/migrations/*.sql` — use the latest `CREATE OR REPLACE`.
- **Understand a business rule:** grep its ID in `FORGE_SPEC.md`, then grep the ID or table in `client/src/server` and tests.
- **Security behavior:** `client/src/__tests__/server/security-*.test.ts` document expected behavior compactly.
- **Use subagents (Explore) for wide sweeps** such as "all places that write to `payments`", and keep only conclusions in context.
- **Demo parity:** a UI change in server mode usually needs the same change in `demo/demo-store.tsx`; grep the action name there.
