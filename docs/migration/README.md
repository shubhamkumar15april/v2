# .NET 10 migration blueprint: index

Status: **foundation implemented** (Phases 1–2), modules in progress — see [MigrationTracker.md](MigrationTracker.md). Baseline commit: `55adb83`.

| Read order | Document | Answers |
| --- | --- | --- |
| 0 | [MigrationTracker.md](MigrationTracker.md) | Live status: done, pending, blocked, deviations |
| 0 | [FoundationReview.md](FoundationReview.md) | Security findings, performance numbers, container smoke evidence |
| 1 | [MigrationRoadmap.md](MigrationRoadmap.md) | Phases, durations, gates, Phase-0 open questions |
| 2 | [CurrentArchitecture.md](CurrentArchitecture.md) | As-is system and the exact contracts to preserve |
| 3 | [TargetArchitecture.md](TargetArchitecture.md) | Target design and 20 decisions (T-01…T-20) |
| 4 | [RiskAssessment.md](RiskAssessment.md) | Risk register, gates, rollback |
| 5 | [ModuleCatalog.md](ModuleCatalog.md) | Per-module purpose, dependencies, .NET target, PG notes, API mapping, complexity, risks |
| 6 | [DomainModel.md](DomainModel.md) | Bounded contexts, aggregates, invariants, domain services |
| 7 | [FolderStructureMapping.md](FolderStructureMapping.md) | Proposed .NET solution tree and file-by-file mapping |
| 8 | [ApiMigrationPlan.md](ApiMigrationPlan.md) | Strangler mechanics, pipeline order, JSON fidelity, parity testing, waves |
| 9 | [DatabaseMigrationPlan.md](DatabaseMigrationPlan.md) | EF Core adoption, Supabase neutralization, data move, password hashes |
| 10 | [HangfireMigrationPlan.md](HangfireMigrationPlan.md) | Background-work inventory, job design, pg_cron cutover |
| 11 | [FrontendIntegrationPlan.md](FrontendIntegrationPlan.md) | Keeping Next.js unchanged, the few required edits, verification |
| 12 | [DockerDeploymentPlan.md](DockerDeploymentPlan.md) | Compose services, images, nginx, config mapping, CI/CD |
| 13 | [DependencyMap.md](DependencyMap.md) | Runtime and module dependencies, npm → NuGet mapping, external systems |

The repository guide for future sessions is the root [CLAUDE.md](../../CLAUDE.md) (section "Migration program").
