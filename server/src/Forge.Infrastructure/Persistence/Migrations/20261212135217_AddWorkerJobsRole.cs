using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Forge.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// Adds the <c>forge_jobs</c> login used by Forge.Worker. It inherits <c>forge_runtime</c> table privileges
    /// (forge.run_maintenance() is SECURITY INVOKER and previously ran as the pg_cron superuser) and owns the
    /// <c>hangfire</c> schema so Hangfire can install and upgrade its tables. The password is set by the operator:
    /// <c>ALTER ROLE forge_jobs PASSWORD '…'</c>.
    /// </summary>
    public partial class AddWorkerJobsRole : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                """
                DO $role$
                BEGIN
                  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'forge_jobs') THEN
                    CREATE ROLE forge_jobs LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
                  END IF;
                END
                $role$;

                GRANT forge_runtime TO forge_jobs;
                GRANT USAGE ON SCHEMA forge TO forge_jobs;
                -- run_maintenance() is SECURITY INVOKER: grant the routines it calls that forge_runtime does not have.
                -- (reconcile_ledgers, reconcile_member, cancel_membership, append_membership_event are inherited.)
                GRANT EXECUTE ON FUNCTION forge.run_maintenance(), forge.run_membership_lifecycle() TO forge_jobs;

                CREATE SCHEMA IF NOT EXISTS hangfire AUTHORIZATION forge_jobs;
                REVOKE ALL ON SCHEMA hangfire FROM PUBLIC;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                """
                DROP SCHEMA IF EXISTS hangfire CASCADE;
                REVOKE EXECUTE ON FUNCTION forge.run_maintenance(), forge.run_membership_lifecycle() FROM forge_jobs;
                REVOKE USAGE ON SCHEMA forge FROM forge_jobs;
                REVOKE forge_runtime FROM forge_jobs;
                """);
        }
    }
}
