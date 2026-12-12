# Frontend integration plan

**Principle:** the frontend should not notice the backend change. Today it calls only relative, same-origin `/api/v1/*` URLs through `useSession().apiFetch` (`client/src/lib/auth/session-context.tsx`) and the typed `openapi-fetch` client. No page or component imports `@/server/*`; the only importer is `app/api/v1/[...path]/route.ts`. This makes a transparent swap feasible.

## 1. Compatibility contract (must hold at every phase)

| Item | Requirement |
| --- | --- |
| Origin | UI and API stay on the **same origin** (nginx path routing). No CORS, no change to `SameSite=Lax` cookies |
| Cookies | `forge_session`, `forge_csrf` keep their names, formats and lifetimes. New `forge_access` is HttpOnly and ignored by the frontend |
| CSRF | `GET /api/v1/session` returns `csrfToken`; the frontend sends `X-CSRF-TOKEN` on writes. The algorithm stays the same |
| Session JSON | `SessionResponseDto` unchanged (`authenticated`, `user{id,displayName,role,permissions[]}`, `branchId`, `branchName`, `expiresAt`, `csrfToken`, `mustChangePassword`) |
| Errors | problem+json shape and `type` codes unchanged. `ApiProblemError` relies on `status`, `detail` and `title` |
| Status codes | 401 → sign-in redirect, 403 `password-change-required` → change-password flow, 428/412 ETag flows, 409 conflicts, 429 `Retry-After` |
| Pagination | `{ items, nextCursor }`. Cursor is opaque to the client |
| Types | `src/lib/api/schema.d.ts` regenerated from `docs/openapi.json` must produce **no TypeScript diff** at cutover |

## 2. Changes required in `client/` (minimal and late)

| When | Change | Why |
| --- | --- | --- |
| Phase 1 | `next.config.ts`: add `output: "standalone"` | Docker image |
| Phase 1 | Add `client/Dockerfile` (or `deploy/docker/Dockerfile.web`) | Containerization |
| Phase 1 | `app/api/health/route.ts`: in server mode report the web layer only (no DB env needed) | The web container no longer holds DB or Supabase config after cutover. `/api/v1/health` remains the DB check |
| Phase 8 | Delete `src/server/**`, `src/app/api/v1/**`, `__tests__/server/**` (moved to xUnit), deps `@supabase/*`, `pg`, `pg-copy-streams`, `server-only`, `@opennextjs/cloudflare`, `wrangler` | Decommission the legacy BFF |
| Phase 8 | Remove server env vars from `.env.example.local`; keep `NEXT_PUBLIC_FORGE_MODE` | Hygiene |
| Optional | `next.config.ts` CSP `connect-src 'self'` unchanged (same origin) | — |

**No page, component, hook or style changes are planned.** Demo mode (`NEXT_PUBLIC_FORGE_MODE=demo`) is untouched and needs no backend.

## 3. Development workflow

- `docker compose -f deploy/compose/compose.dev.yaml up postgres api worker` and `npm run dev` (port 3000). The Next dev server proxies `/api/v1/*` to `http://localhost:8080` through a **dev-only** rewrite in `next.config.ts` (`rewrites()` when `FORGE_API_ORIGIN` is set). This keeps the browser same-origin.
- Alternatively, run the whole stack behind nginx on `https://forge.localhost`.
- `npm --prefix client run gen:api` continues to work. The source is `docs/openapi.json`, which is now produced by the .NET build and diffed in CI.

## 4. Verification

1. **Type parity**: regenerate `schema.d.ts` from the .NET document and require `git diff --exit-code`.
2. **E2E parity**: run the existing Playwright suites `m2-server.spec.ts` and `m3-operations.spec.ts` (+ axe) against the Compose stack, in CI, on every PR in the `server/` tree.
3. **Shadow comparison** (Phases 3–7): the parity harness replays recorded requests against both backends and diffs status, headers and JSON (see `ApiMigrationPlan.md` §5).
4. **Manual smoke** per release: sign-in, Owner MFA, branch switch, enrollment, payment + refund, check-in, class booking, CSV preview/apply, privacy export, offline page.

## 5. PWA and caching

`public/sw.js` already excludes `/api/*` and authenticated HTML. The API keeps sending `Cache-Control: private, no-store, no-cache, must-revalidate`. nginx must not add caching to `/api/`.
