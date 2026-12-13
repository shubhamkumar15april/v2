# .NET 10 migration: index

**Reality:** production runs on the Next.js BFF + Supabase. The .NET backend in `apps/api/` (`Forge.slnx`) has its foundation built and tested, serves **1 of 163** operations (`/health`), and is not deployed. Live status: [MigrationTracker.md](MigrationTracker.md).

Each topic document starts every section with a **Status** line (implemented / not implemented, as of the last review). The per-file review that produced this layout is in [../README.md](../README.md#documentation-review-2026-12-13).

| Document | Read it for |
| --- | --- |
| [MigrationTracker.md](MigrationTracker.md) | **Start here.** What is done, in progress, blocked; verification evidence |
| [Roadmap.md](Roadmap.md) | Phases P0–P8 and waves, cleanup priorities R1–R13, technical-debt register TD-01–TD-20 |
| [CurrentArchitecture.md](CurrentArchitecture.md) | The running system as the behavioural source of truth; **§3 lists the contracts a port must reproduce byte for byte**; data flows F1–F7 |
| [TargetArchitecture.md](TargetArchitecture.md) | Decisions T-01–T-20, domain model, solution layout, dependency and package mapping |
| [Api.md](Api.md) | All 163 operations with access and UI callers, consolidation decisions, strangler mechanics, per-module porting guide, frontend contract |
| [DataAndJobs.md](DataAndJobs.md) | EF Core adoption of the Supabase schema, measured index/query work, pg_cron → Hangfire |
| [Security.md](Security.md) | Controls, OWASP mapping, Argon2id decision, health-data envelope (`frg_hd1`), audit findings, backlog |
| [CostAndPerformance.md](CostAndPerformance.md) | Cost drivers, hosting options, performance levers (no Redis until more than one API instance) |
| [Deployment.md](Deployment.md) | Docker images, Compose, nginx, configuration mapping, CI/CD for the .NET services |
| [RiskAssessment.md](RiskAssessment.md) | Risk register, gates G1–G4, rollback per phase |
| [reviews/](reviews/) | Dated point-in-time records: [enterprise review](reviews/2026-12-13-enterprise-review.md) (scores, verdict, audit evidence) and [documentation review](reviews/2026-12-13-docs-review.md) (2026-12-13). Open items live in MigrationTracker and Roadmap |

How to port a module, and the rules while porting, are in the root [CLAUDE.md](../../CLAUDE.md) ("Migration program").
