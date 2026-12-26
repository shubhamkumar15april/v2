# apps/web — Next.js frontend

The Forge UI (installable PWA). Until the .NET port completes it also serves the legacy `/api/v1` BFF from `src/server`.

```text
apps/web/
├── src/
│   ├── app/          routes only: each page.tsx re-exports a module screen (app/api/v1 = legacy BFF entry)
│   ├── modules/      one folder per business domain: screens/, components/, api/, lib/, index.ts
│   ├── shared/       ui primitives, layout, navigation, routing, api client, auth/session, config, customization, lib, pwa, theme
│   ├── generated/    api-schema.d.ts from packages/api-contract (never edit)
│   ├── demo/         demo-mode store and fictional data
│   ├── server/       legacy BFF (api, features, services, domain, platform), deleted after the .NET port
│   └── styles/       Tailwind v4 tokens (globals.css)
├── worker/           Cloudflare Worker entry: edge gate + /api/* proxy to the .NET API (off until FORGE_API_ORIGIN)
├── tests/            Vitest: unit/ and integration/ (folders mirror src/ and worker/), support/ (setup)
├── scripts/          setup, backup, Cloudflare deploy, health-data re-keying, lint checks (file names, data flow)
├── public/           manifest, service worker, icons, Cloudflare _headers
└── *.config.*        next, eslint, vitest, postcss, open-next, wrangler, tsconfig
```

## Screens

A screen that has a server and a demo variant is a small dispatcher, `screens/<x>-screen.tsx`, that renders
`screens/<x>/server-view.tsx` or `screens/<x>/demo-view.tsx`; code both use goes in `screens/<x>/shared.tsx` (examples:
`billing`, `classes`, `members`). Keep files under about 800 lines: split along these seams, or move pure data and
normalisers into a `*-model.ts` next to the component (as `shared/customization/preferences-model.ts`). File and folder
names are kebab-case in `src/`, `tests/`, `scripts/`, `public/` and `worker/` (`scripts/check-file-names.mjs`).

## Import rules (enforced by ESLint)

| Folder | May import |
| --- | --- |
| `app/` | `modules/<x>` (index only), `shared/` |
| `modules/<x>/` | its own files, other modules via `@/modules/<name>`, `shared/`, `generated/`, `demo/` |
| `shared/`, `demo/`, `generated/` | `shared/`, `generated/` (never modules or routes) |
| `server/` | never imported by UI code |

Data flow: screen → `modules/<x>/api/*.ts` (generated types) → `useSession().apiFetch` → `/api/v1`. See [docs/architecture/data-flow.md](../../docs/architecture/data-flow.md).

## Commands (from the repo root)

| Command | Does |
| --- | --- |
| `npm ci --prefix apps/web` | install |
| `npm run dev` / `npm run start:demo` | server mode on :3000 / browser-only demo |
| `npm run verify` | lint (incl. file-name and data-flow checks) → Prettier → typecheck → Vitest → build |
| `npm --prefix apps/web run gen:api` | regenerate `src/generated` after a contract change |
| `npm run build` | server mode (SSR, BFF included), into `.next` or the folder in `FORGE_NEXT_DIST_DIR` |
| `npm run build:static` | static export to `out` (`FORGE_RENDER_MODE=static`, no route handlers), deployed with `wrangler.static.jsonc` ([ADR 0005](../../docs/adr/0005-nextjs-frontend-on-cloudflare.md)) |
| `npm run format` | Prettier (config at the repo root) |
| `npm --prefix apps/web run headers` | regenerate `public/_headers` from `security-headers.ts`, the only place for security headers; lint checks it |

## Tests (Vitest)

- `tests/unit/`: one module in isolation: pure functions, the demo store, platform clients with mocked network, the edge worker. Folders mirror `src/` (`server/platform`, `shared/api`, …) and `worker/`.
- `tests/integration/`: layers wired together: BFF route handlers through context, access and the registry with a fake database; React providers with screens and `apiFetch`; the route table against `packages/api-contract/openapi.json`.
- `tests/database/`: every BFF operation against a real PostgreSQL 17 with the rights of `forge_runtime`: a gym set up from nothing and used by every role, then every read for every role that may make it. Only Supabase Auth and outside services are stand-ins. An operation that is not run has to be listed with its reason (`notRun` in `operations.test.ts`). `older-database.test.ts` opens the screens on a database without the newest migrations. Skipped without `FORGE_TEST_DATABASE_URL`; required in CI.
- Tests run in Node; a file that renders React starts with `// @vitest-environment jsdom`.

```powershell
npm run test:unit
```

```powershell
npm run test:integration
```

The database tests need a PostgreSQL 17 server on this machine. They create a database with a random name and drop it afterwards:

```powershell
docker run -d --name forge-test-db -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:55432:5432 postgres:17-alpine
```

```powershell
$env:FORGE_TEST_DATABASE_URL = "postgresql://postgres:postgres@127.0.0.1:55432/postgres"; npm run test:database
```

Browser tests live outside this app, in [`tests/e2e`](../../tests/e2e/README.md).
