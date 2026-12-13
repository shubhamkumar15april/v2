# Forge

Forge is a gym management app built with Next.js App Router, TypeScript, and Tailwind CSS. Supabase provides Auth, PostgreSQL, scheduled maintenance, and the CSV preview function. Cloudflare Workers hosts the UI and `/api/v1` through OpenNext.

## Development

With Node.js 24 LTS, install the client dependencies from the repository root.

```sh
npm ci --prefix client
npm run dev
```

For a new Supabase project, configure `client/.env.local` from [the template](client/.env.example.local) and follow the [Supabase setup guide](docs/SUPABASE_CLOUDFLARE.md) before starting the app. Visit `http://localhost:3000/setup` to initialize an empty database or `/login` to sign in.

Run `npm run start:demo` for the browser-only demo at `http://localhost:3000/overview`.

## Using a second machine

Use Node.js 24 LTS and `npm ci --prefix client`. Copy the runtime values from `client/.env.local` through a secure channel (never commit them): `NEXT_PUBLIC_FORGE_MODE=server`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `FORGE_DATABASE_URL`, `FORGE_APP_SECRET`, `FORGE_IMPORT_SECRET`, and the MFA/health key settings if configured. Keep the app, MFA and health keys identical across machines that share a Supabase project. If `FORGE_DATABASE_URL` uses `sslrootcert`, copy the CA certificate too and fix its absolute path. Then run `npm run dev`, check `http://localhost:3000/api/v1/health`, and sign in.

## Verification and deployment

```sh
npm run verify        # lint, typecheck, Vitest, production build
npm run test:e2e      # demo-mode browser suite
npm run cf:build && npm run cf:verify
```

Releases go through the **Deploy** GitHub workflow (`.github/workflows/deploy.yml`); see the runbook.

See the [deployment guide](docs/SUPABASE_CLOUDFLARE.md) for the Supabase migrations, environment variables, Hyperdrive, and Cloudflare release commands. The [operations runbook](docs/RUNBOOK.md) covers health checks, recovery, and credential rotation.

## Code and contracts

- `client/src/app` contains pages and the Next.js API entry point.
- `client/src/server` contains the [server architecture](docs/ARCHITECTURE.md).
- `supabase/` contains database migrations, the CSV preview function, and recovery SQL.
- [OpenAPI](docs/openapi.json) defines the HTTP contract. Run `npm --prefix client run gen:api` after changing the contract.
- [Forge specification](docs/FORGE_SPEC.md) describes the product and its acceptance criteria. All documentation is indexed in [docs/README.md](docs/README.md); the .NET migration is in [docs/migration](docs/migration/README.md).
