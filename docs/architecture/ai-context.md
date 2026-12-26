# Context-loading guide for future sessions

Prioritized list of what to load, and how to find things cheaply. Sizes of everything: [project-size.md](project-size.md).

## 1. Most critical modules (break these, break Forge)

1. `apps/web/src/server/api/dispatch.ts` — every API request: rate limit, CSRF, auth, role check, error mapping.
2. `apps/web/src/server/features/identity/session.ts` (+ `credentials.ts`, `mfa.ts`) — sessions, CSRF, throttling, MFA.
3. `apps/web/src/server/platform/postgres.ts` — connection pool/Hyperdrive, transactions (SAVEPOINT nesting), timeouts.
4. `apps/web/src/server/features/billing.ts` + `services/idempotency.ts` — money paths, append-only ledgers.
5. `apps/web/src/server/features/memberships.ts` + migration `…0400_membership_lifecycle.sql` — membership state machine.
6. `infra/supabase/migrations/20261207000100_forge_schema.sql` — table definitions, constraints, grants.
7. `apps/web/src/shared/auth/session-context.tsx` — every server-mode page's data access.

## 2. Most frequently referenced code

`apps/web/src/server/api/context.ts`, `apps/web/src/server/api/problem.ts`, `apps/web/src/server/api/input.ts`, `apps/web/src/server/domain/access.ts`, `apps/web/src/server/services/audit.ts`, `apps/web/src/shared/ui/*`, `shared/layout/page-header.tsx`, `shared/auth/session-context.tsx`, `demo/demo-store.tsx`.

## 3. Files worth loading first (cheap, high value)

| Order | File | Why | Size |
| --- | --- | --- | --- |
| 1 | `CLAUDE.md` | Repo guide | small |
| 2 | `docs/architecture/overview.md` | Layers, request lifecycle, flows | small |
| 3 | `apps/web/src/server/api/registry.ts` | Map of all feature modules (+ `workspaces.ts` screen reads) | 44 lines |
| 4 | `apps/web/src/server/api/context.ts` | Route/Context types, ETag helpers | 87 lines |
| 5 | `apps/web/src/server/domain/access.ts` | Roles and role groups | 23 lines |
| 6 | the one feature file you are changing | Its SQL, validation, routes (routes array at bottom) | 100–1200 lines |

## 4. Files to avoid reading whole

| File | Instead |
| --- | --- |
| `apps/web/src/generated/api-schema.d.ts` (280 KB, generated) | grep the path or schema name |
| `packages/api-contract/openapi.json` (459 KB) | print one operation or one schema (commands in §5) |
| `docs/migration/tracker.md` (104 KB), `docs/audit/*` (150 KB), `docs/architecture/{api-review,security,navigation-review}.md` (40–58 KB each) | `grep -n '^#' <file>`, then read one section; in the audit files grep the finding ID (`F-32`) |
| `docs/archive/`, `docs/product/design-reference/`, lock files, `apps/api/tests/vectors/parity-vectors.json` | skip unless the task is about them |
| `docs/product/spec.md` (241 KB) | grep by requirement ID (`FR-PAY-02`, `AC-113`, `D-25`) |
| Large source files (`server/features/biometrics.ts` 1.4k lines, `server/features/members.ts` 0.9k, `modules/accounts/screens/accounts-screen.tsx` 0.9k, `demo/demo-fixtures.ts` 0.8k) | grep for the function/section, read a range |
| `node_modules`, `.next*`, `.open-next`, `apps/api/**/bin`, `apps/api/**/obj`, `tests/*/reports` | never, except `node_modules/next/dist/docs/` for Next 16 API questions |

## 5. Retrieval strategy

- **Read one operation of the contract** (under 1 KB instead of 459 KB):

  ```sh
  node -p "JSON.stringify(require('./packages/api-contract/openapi.json').paths['/api/v1/members/{id}'].get,null,1)"
  ```

- **Read one schema:** the same with `.components.schemas['<Name>']`.
- **List operations by word:** `node -p "Object.entries(require('./packages/api-contract/openapi.json').paths).flatMap(([p,o])=>Object.keys(o).map(m=>m+' '+p)).filter(x=>x.includes('invoice')).join('\n')"`.
- **Run tests cheaply:** one file with `npx vitest run <file>` in `apps/web`, and only the end of the output for whole suites.
- **Find an endpoint's implementation:** `grep -rn 'path: "/payments/{id}/refunds"' apps/web/src/server/features` → read the handler above the routes array.
- **List all endpoints of a domain:** `grep -oE 'method: "[A-Z]+", path: "[^"]+", access: [a-zA-Z"]+' apps/web/src/server/features/<file>.ts`.
- **Find which page calls an endpoint:** `grep -rn "apiFetch(.*/renewals" apps/web/src/modules`.
- **Find a table's schema:** `grep -nE "(CREATE|ALTER) TABLE (IF NOT EXISTS )?(forge\.)?<name>\b" infra/supabase/migrations/*.sql` — migrations mostly set `search_path TO forge` and omit the prefix; later migrations alter earlier ones, so check all hits.
- **Find a DB routine:** `grep -n "FUNCTION forge.<name>" infra/supabase/migrations/*.sql` — use the latest `CREATE OR REPLACE`.
- **Understand a business rule:** grep its ID in `docs/product/spec.md`, then grep the ID or table in `apps/web/src/server` and tests.
- **Security behavior:** `apps/web/tests/unit/server/api/security-hardening.test.ts` and `apps/web/tests/integration/server/security-penetration.test.ts` document expected behavior compactly.
- **Use subagents (Explore) for wide sweeps** such as "all places that write to `payments`", and keep only conclusions in context.
- **Demo parity:** a UI change in server mode usually needs the same change in the demo store (`demo/demo-store/use-demo-*.ts`); grep the action name there.
