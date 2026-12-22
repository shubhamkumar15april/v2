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

Porting a module: see "Porting a BFF module to .NET" in the root [CLAUDE.md](../../CLAUDE.md). Status: [docs/migration/tracker.md](../../docs/migration/tracker.md).
