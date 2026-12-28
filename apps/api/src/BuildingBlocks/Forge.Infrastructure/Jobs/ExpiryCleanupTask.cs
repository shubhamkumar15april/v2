using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using NodaTime;

namespace Forge.Infrastructure.Jobs;

/// <summary>
/// The clean-up tail of <c>forge.run_maintenance()</c> (20261228100000_job_reporting.sql), statement for statement,
/// with <c>now()</c> replaced by the injected clock: expired export snapshots, import previews, sign-in throttles,
/// idempotency records, MFA challenges, job runs older than 30 days and long-dead sessions.
/// </summary>
public sealed class ExpiryCleanupTask(IUnitOfWork unitOfWork, ISqlExecutor sql, IClock clock) : IMaintenanceTask
{
    private static readonly string[] Statements =
    [
        "UPDATE forge.export_artifacts SET snapshot = NULL, deleted_at = $1 WHERE expires_at <= $1 AND deleted_at IS NULL",
        "DELETE FROM forge.import_previews WHERE expires_at <= $1 AND applied_at IS NULL",
        """
        UPDATE forge.import_previews SET parsed_rows = '[]', errors = '[]'
          WHERE expires_at <= $1 AND applied_at IS NOT NULL AND (parsed_rows <> '[]' OR errors <> '[]')
        """,
        "DELETE FROM forge.auth_throttles WHERE minute < $1::timestamptz - interval '1 day'",
        "DELETE FROM forge.idempotency_records WHERE expires_at <= $1",
        "DELETE FROM forge.mfa_challenges WHERE expires_at <= $1",
        "DELETE FROM forge.job_runs WHERE started_at <= $1::timestamptz - interval '30 days'",
        """
        DELETE FROM forge.sessions
          WHERE absolute_expires_at <= $1::timestamptz - interval '1 day'
            OR (revoked_at IS NOT NULL AND revoked_at <= $1::timestamptz - interval '7 days')
        """,
    ];

    public int Order => 100;

    public string Name => "expiry_cleanup";

    public Task<int> RunAsync(CancellationToken cancellationToken) =>
        unitOfWork.InTransactionAsync(
            async ct =>
            {
                var now = clock.GetCurrentInstant();
                var total = 0;
                foreach (var statement in Statements)
                {
                    total += await sql.ExecuteAsync(statement, [now], ct).ConfigureAwait(false);
                }

                return total;
            },
            cancellationToken);
}
