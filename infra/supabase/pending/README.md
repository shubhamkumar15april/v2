# Held-back migrations (ADR 0004: no PL/pgSQL)

The files here are **not** applied: `supabase db push` reads only `../migrations`, and the .NET baseline embeds only
`../migrations`. Production (the Next.js BFF and pg_cron) still calls the PL/pgSQL functions, so dropping them now
would break it.

The C# replacements exist and are parity-tested against the SQL functions on the same PostgreSQL 17 rows
(`apps/api/tests/Integration/Forge.IntegrationTests/Plpgsql/`). `DroppedFunctionsTests` applies `drop_plpgsql_functions.sql` to its own
database and checks that schema `forge` has no functions left and that the C# services still work.

## When to apply

Move each file into `../migrations` with a new timestamped name (never edit an applied migration) once:

| File | Preconditions |
| --- | --- |
| `unschedule_pg_cron.sql` | Forge.Worker deployed with `Forge__Jobs__Maintenance__Enabled=true` and its first runs healthy in Grafana. |
| `drop_plpgsql_functions.sql` | pg_cron unscheduled; Memberships, Billing, Privacy, Imports and Identity served by .NET (flags on); the `forge-csv-preview` edge function retired; no BFF code calls `forge.*(...)` (`grep -rn "forge\.[a-z_]*(" apps/web/src/server`). |

**.NET databases.** The baseline replays every file in `../migrations` before the EF migration `AddWorkerJobsRole`,
which grants EXECUTE on `run_maintenance` and `run_membership_lifecycle`. So when the drop moves into `../migrations`,
exclude it from the baseline in `BaselineScripts` (as the pg_cron schedule file already is) and add an EF migration
that runs the same `DROP FUNCTION` statements after `AddWorkerJobsRole`. Otherwise fresh .NET installs fail on the grant.
