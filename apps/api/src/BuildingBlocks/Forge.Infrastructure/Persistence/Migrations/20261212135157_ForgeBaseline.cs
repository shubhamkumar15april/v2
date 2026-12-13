using Forge.Infrastructure.Persistence.Baseline;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Forge.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// Creates the complete <c>forge</c> schema on an empty database from the embedded baseline SQL
    /// (compatibility preamble + infra/supabase/migrations, excluding the pg_cron schedule).
    /// Existing Supabase databases are adopted instead (<c>forge-tools db adopt</c>), never re-created.
    /// </summary>
    public partial class ForgeBaseline : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            foreach (var (_, sql) in BaselineScripts.Load())
            {
                migrationBuilder.Sql(sql);
            }
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder) =>
            throw new System.NotSupportedException(
                "The Forge baseline cannot be rolled back automatically. Restore from an encrypted backup instead.");
    }
}
