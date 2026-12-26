# apps/api — C# / ASP.NET Core 10 API

Modular monolith that takes over `/api/v1` from the legacy BFF one module at a time, behind `Forge:Migration:Modules:<Name>` flags. Unported operations are forwarded to the BFF through YARP.

```text
apps/api/
├── Forge.slnx                     the solution
├── Directory.Build.props          net10.0, nullable, warnings as errors, analyzers
├── Directory.Packages.props       central package versions
├── global.json · .config/         SDK pin, local dotnet tools (dotnet-ef)
├── src/
│   ├── Host/                      runnable programs
│   │   ├── Forge.Api              HTTP pipeline, auth, CSRF, module loading, YARP fallback
│   │   ├── Forge.Worker           Hangfire background jobs
│   │   └── Forge.Tools            operator CLI: db migrate/adopt/roles
│   ├── BuildingBlocks/            shared code every module may use
│   │   ├── Forge.SharedKernel     ids, problems, money, gym calendar, roles, session model
│   │   ├── Forge.Application      use-case abstractions (IUnitOfWork, ISqlExecutor, IAuditWriter…), input helpers
│   │   ├── Forge.Modularity       module contract: IForgeModule, ForgeAccess, JsonBody, request helpers
│   │   └── Forge.Infrastructure   PostgreSQL, EF Core, security, crypto, idempotency, jobs, observability
│   └── Modules/                   one project per business domain
│       └── Forge.Modules.<Name>   Domain/ · Application/ · Infrastructure/ · Endpoints/ · <Name>Module.cs
└── tests/
    ├── Forge.Testing/                 shared support library: test databases, parity vectors, fakes
    ├── Unit/Forge.UnitTests/          no Docker: Architecture/ · SharedKernel/ · Infrastructure/ · Modules/<Name>/
    ├── Integration/
    │   ├── Forge.IntegrationTests/        PostgreSQL 17: Api/{Hosting,Pipeline,Contract,Modules/<Name>} · Database/ · Plpgsql/
    │   └── Forge.Worker.IntegrationTests/ the Hangfire worker host
    └── vectors/                       parity vectors generated from the TypeScript BFF
```

## Tests

- **Unit** (`tests/Unit`): one class or rule in isolation, in memory. No Docker, no database, no host; the whole project runs in seconds. Domain rules, parity vectors, crypto, options, architecture.
- **Integration** (`tests/Integration`): real PostgreSQL 17 through Testcontainers (Docker). The API over HTTP, the database layer and roles, the PL/pgSQL parity suites, and the worker host.
- Folders inside each project mirror `src` (`Modules/<Name>`, `Infrastructure`, …); namespaces follow folders. Shared helpers go in `Forge.Testing`, never copied between projects.

```powershell
dotnet test --project tests/Unit/Forge.UnitTests
```

```powershell
dotnet test --solution Forge.slnx
```

## Dependency rules (enforced by `Forge.UnitTests/Architecture`)

Host → Modules → BuildingBlocks, never the other way. Modules never reference each other. Module `Domain/` code has no EF, HTTP or Hangfire. Request flow inside a module: `Endpoints/` → one use case per operation in `Application/` → store in `Infrastructure/` ([docs/architecture/data-flow.md](../../docs/architecture/data-flow.md)).

## Commands (from `apps/api/`)

```sh
dotnet tool restore
dotnet build Forge.slnx
dotnet test --solution Forge.slnx                 # PostgreSQL 17 suites need Docker
dotnet format Forge.slnx --verify-no-changes
```

- New EF migration (only for tables .NET owns): `dotnet tool run dotnet-ef migrations add <Name> -p src/BuildingBlocks/Forge.Infrastructure -s src/Host/Forge.Tools -o Persistence/Migrations`. For `dotnet ef`, `-c` means `--context`; use `--configuration`.
- Images, from the repo root: `docker build -f infra/docker/Dockerfile.dotnet --target api|worker|tools .`
- Parity vectors, from the repo root, after changing BFF crypto, date or JSON code:

```sh
node --no-warnings --experimental-transform-types --conditions=react-server --import ./apps/api/tests/vectors/register.mjs apps/api/tests/vectors/generate-vectors.mjs
```

## Module flags

`Forge:Migration:Modules:<Name>`. All 18 are listed in `appsettings.json` (tested) and only Health is on, so the API serves 1 of 166 contract operations by default. The other 165, by module: Identity 22 (accounts, MFA and API keys included), Operations 18, Biometrics 15, Billing 14 (reconciliation, cash desk and sales included), Organization 14, Members 12, Portal 11, Classes 9, Leads 9, Catalog 8, Integrations 7 (Pay now through Razorpay included), Memberships 7, Privacy 5, Reports 3, Imports 2, Workspaces 1, and Media 8 (Bunny Stream; only in .NET, marked `x-forge-backend: dotnet` in the contract, and the BFF answers 404). The remaining 158, `/health` included, are in both backends, and both stay (owner's decision, 2026-12-25).

## Porting a BFF module to .NET

1. Create `src/Modules/Forge.Modules.<Name>/` (Domain/, Application/, Infrastructure/, Endpoints/, `<Name>Module.cs` implementing `IForgeModule`, with services in `AddServices`). Add it to `Forge.slnx` and `ModuleRegistry.BuiltIn`.
2. Follow [data-flow.md](../../docs/architecture/data-flow.md) (reference: `Forge.Modules.Operations`): `Endpoints/` → one use case per operation in `Application/` → store in `Infrastructure/` using `ISqlExecutor` with the BFF SQL verbatim. Port behavior from the TypeScript feature file and SQL (the source of truth), including messages, validation order and status codes. Use `.WithForgeAccess(...)` for access and `IUnitOfWork` + `IAuditWriter`/`IIdempotencyService` for writes; give responses real schemas in the contract.
3. Restate the module's Vitest behavior in xUnit; parity and contract tests must pass, and so must the browser suites through the .NET front door.
4. Move the web screens' calls into `modules/<m>/api/` (lowers the `check-data-flow` baseline). Enable `Forge:Migration:Modules:<Name>`. Unported operations keep going to the BFF through YARP (`Forge:LegacyBff:BaseUrl`).
5. Update [docs/migration/tracker.md](../../docs/migration/tracker.md).
