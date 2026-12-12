# Database migration plan

**Principle:** the database schema is a working, constraint-rich asset. Adopt it, don't redesign it. EF Core is layered on top of the existing schema (database-first), and the data never needs transformation except for password hashes and the Supabase-specific objects.

## 1. Target

| Item | Target |
| --- | --- |
| Engine | PostgreSQL **17** (current Supabase local config is 17, so no major-version jump) |
| Hosting | Container in dev and CI. Prod: managed PG 17 (RDS/Azure Flexible/Cloud SQL/Supabase-as-plain-Postgres) or a VM with streaming replica + PITR (pgBackRest/WAL-G) |
| Schemas | `forge` (business, unchanged), `hangfire` (job storage), `extensions` (pg_trgm, btree_gist, kept for index opclass references such as `extensions.gin_trgm_ops`) |
| Roles | `forge_migrator` (DDL), `forge_runtime` (API), `forge_importer` (CSV preview), `forge_jobs` (worker; runtime grants + maintenance routines + `hangfire` schema owner) |
| Access | Npgsql 10 `NpgsqlDataSource` per role. Pool sizing via config (current defaults: 15, or 6 behind a session pooler). Command timeout 15 s (`FORGE_DB_QUERY_TIMEOUT_MS`) |

## 2. Supabase-specific objects to neutralize

| Object | Where | Action |
| --- | --- | --- |
| `REFERENCES auth.users(id)` on `users.auth_user_id` | `…0200_server_auth.sql` | Drop the FK at Supabase exit. Keep the column (nullable) for traceability, then drop it in a later cleanup migration |
| `forge.provisioned_auth_user()` reads `auth.users` | `…0200_server_auth.sql` | Replace with a local lookup (or drop it) when Identity moves |
| `forge.auth_erasure_tasks` (delete Supabase auth users) | `…0100_security_hardening.sql` | Becomes a local user-scrub job. Table kept for queue and audit |
| Roles `anon`, `authenticated` in REVOKE statements | several migrations | Baseline for vanilla PG: create them as `NOLOGIN` placeholder roles (keeps the scripts valid) or strip the statements. **Choose: create placeholders** (zero script edits) |
| `CREATE EXTENSION … WITH SCHEMA extensions` | `…0100_forge_schema.sql` | `CREATE SCHEMA IF NOT EXISTS extensions` first in the baseline |
| `pg_cron` + `cron.schedule('forge-maintenance')` | `…0700_schedule_jobs.sql` | `cron.unschedule('forge-maintenance')` at Hangfire cutover. Omit pg_cron from the vanilla baseline |
| `sessions.auth_session_id` | identity | Nullable after the Identity cutover |

## 3. EF Core adoption (database-first, then code-first evolution)

1. **Baseline scripts** _(implemented)_: `supabase/migrations/*.sql` are embedded into Forge.Infrastructure at build time (single source of truth during coexistence) and preceded by `Persistence/Baseline/000_vanilla_postgres_compat.sql` (placeholder `anon`/`authenticated` roles, an `auth.users` stand-in). The pg_cron script is excluded.
2. **Baseline migration** _(implemented)_: EF migration `ForgeBaseline` executes those scripts in order. For **existing** databases, insert the `__EFMigrationsHistory` row for `0001_Baseline` (one-time `Forge.Tools db adopt`) instead of executing it.
3. **Model**: scaffold with `dotnet ef dbcontext scaffold` as a starting point only, then hand-curate configurations per module (`IEntityTypeConfiguration<T>`). Keep table and column names (snake_case via explicit mapping or `EFCore.NamingConventions`).
4. **Types**: `text` IDs with prefixes → strongly typed IDs (`MemberId`) via value converters. `date` → NodaTime `LocalDate`. `timestamptz` → `Instant`. `bigint` minor units → `long`. `jsonb` → `JsonDocument` or owned JSON (EF 10 complex types / `ToJson`). Enums stored as varchar → string converters with the **current literal values**.
5. **Concurrency**: `version` columns → `[ConcurrencyCheck]`/`IsConcurrencyToken()`, which matches ETag/If-Match semantics.
6. **Append-only tables** (`payments`, `payment_allocations`, `refunds`, `expenses`, `inventory_movements`, `lead_activities`, `membership_events`, `audit_events`, `privacy_action_tombstones`): mark as insert-only (an interceptor rejects Modified/Deleted). DB grants stay the final guard.
7. **Future migrations**: EF Core migrations generated from the model, **reviewed as SQL** (`dotnet ef migrations script --idempotent`) and applied by a migration job (`Forge.Tools db migrate`) as `forge_migrator`, never by the API at startup.
8. **PL/pgSQL routines and constraints** stay as SQL. Changes go through `migrationBuilder.Sql()` with versioned `.sql` files under `Persistence/Sql/`.

## 4. Data movement (Supabase → standalone PostgreSQL 17)

Performed in **Phase 6**, after Identity runs on .NET and no request depends on Supabase Auth.

1. **Pre-copy password hashes**: `UPDATE forge.users u SET password_hash = a.encrypted_password, password_hash_alg = 'bcrypt-supabase' FROM auth.users a WHERE a.id = u.auth_user_id;` (run on Supabase, inside `forge` schema data).
2. **Freeze writes** (maintenance page via nginx, or API read-only flag). Expected window: minutes (a gym-scale DB is small; Supabase Free limit is 500 MB).
3. `pg_dump --schema=forge --format=custom` (+ `extensions` objects) → `pg_restore` into the target PG 17 that has the baseline roles. Use `--no-owner --role=forge_migrator`, then re-apply grants.
4. Run `0002_SupabaseExit` migration (drop the `auth.users` FK, replace `provisioned_auth_user`, make `auth_session_id` nullable).
5. **Verify**: row counts per table, ledger totals (`reconcile_ledgers` produces no new incidents), sequences (`invoice_sequences`, `member_sequences`), sample logins (bcrypt fallback), constraint validation (`ALTER TABLE … VALIDATE CONSTRAINT`).
6. Switch the connection strings, then unfreeze. Keep Supabase **read-only for 30 days** as a rollback source.
7. After 30 days: decommission Supabase and archive `supabase/`.

**Encrypted backups**: `Forge.Tools backup` reimplements `FRGBKP01` (magic, metadata JSON with `KeyId`, AES-256-GCM, SHA-256 checksum) so existing backups stay restorable. Verify by restoring a backup produced by `client/scripts/backup.mjs` with the .NET tool in CI.

## 5. Performance and indexing

- Keep the existing indexes (trigram `members.search_text`, `users` display_name/email GIN, `invoices(branch_id,member_id,status)`, `bookings(class_id,status)`, `payments(branch_id,received_at)`).
- EF: `AsNoTracking()` on all reads, `AsSplitQuery()` where includes explode, compiled queries for check-in, member search and session validation. Use `ExecuteUpdate`/`ExecuteDelete` for set operations on mutable tables only.
- Run `EXPLAIN (ANALYZE, BUFFERS)` on the A10.1 dataset for the top 20 queries before each wave sign-off.
- `pg_stat_statements` enabled in staging and prod. Slow-query log at 250 ms.

## 6. Testing

- `Forge.Infrastructure.Tests` with Testcontainers PG 17: the baseline applies cleanly on vanilla PG. Grants are verified (UPDATE on `payments` as `forge_runtime` must fail). Constraints are verified (`end_date ≥ start_date`, freeze EXCLUDE). Routines are verified (`run_membership_lifecycle` with a frozen-clock fixture).
- **Schema drift check** in CI: `pg_dump --schema-only` of (baseline + EF migrations) compared with the committed snapshot.
