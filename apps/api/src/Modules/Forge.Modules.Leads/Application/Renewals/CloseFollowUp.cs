using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Leads.Application.Renewals;

/// <summary>
/// <c>POST /memberships/{id}/follow-ups/{followUpId}/close</c> (desk): idempotent; an already closed follow-up is
/// returned unchanged and not audited again.
/// </summary>
public sealed class CloseFollowUp(ICurrentSession currentSession, IUnitOfWork unitOfWork, IRenewalStore store, IAuditWriter audit, IClock clock)
{
    public Task<FollowUpClosed> ExecuteAsync(string membershipId, string followUpId, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var record = await store.LockFollowUpAsync(followUpId, membershipId, session.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Follow-up not found.");
                if (record.Status == "closed")
                {
                    return record;
                }

                var closedAt = clock.GetCurrentInstant();
                await store.CloseAsync(record.Id, closedAt, ct).ConfigureAwait(false);
                await audit.WriteAsync("renewal.follow_up_closed", "membership", record.MembershipId, cancellationToken: ct).ConfigureAwait(false);
                return record with { Status = "closed", ClosedAt = JsTimestamp.Format(closedAt) };
            },
            cancellationToken);
    }
}
