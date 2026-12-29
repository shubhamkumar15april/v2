using Forge.Application.Abstractions;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Identity;

namespace Forge.Infrastructure.Audit;

/// <summary>
/// Queues an email to the holder of the account that an audit row is about, in the same transaction
/// (services/account-notices.ts). The branch's messaging gateway sends it with the next run of
/// <c>forge-reminder-dispatch</c>; a branch without one sends nothing, and My Account shows the same events. One request
/// tells a person one thing.
/// </summary>
internal sealed class AccountNotices(ISqlExecutor sql, IDatabaseSchema schema)
{
    public async Task TellAsync(
        string action, string userId, IReadOnlyDictionary<string, object?>? metadata, string branchId, string traceId, CancellationToken cancellationToken)
    {
        var locked = action is AccountEvents.SignInFailed or AccountEvents.StepUpFailed && metadata?.GetValueOrDefault("locked") is true;
        if ((!locked && !AccountEvents.Told.Contains(action))
            || !await schema.HasColumnAsync("forge.reminder_jobs", "user_id", cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        await sql.ExecuteAsync(
                """
                INSERT INTO forge.reminder_jobs
                  (id,branch_id,user_id,channel,template_key,recipient,payload_json,status,idempotency_key,created_by,created_at)
                SELECT $1::text,$2::text,u.id,'email','account_notice',u.email,
                  jsonb_build_object('event',$4::text,'displayName',u.display_name,'occurredAt',now()),'queued',$5::text,'system:account-notice',now()
                FROM forge.users u WHERE u.id=$3::text AND u.email IS NOT NULL
                ON CONFLICT DO NOTHING
                """,
                [ForgeId.New("rem"), branchId, userId, locked ? "auth.locked" : action, $"account:{traceId}:{userId}"],
                cancellationToken)
            .ConfigureAwait(false);
    }
}
