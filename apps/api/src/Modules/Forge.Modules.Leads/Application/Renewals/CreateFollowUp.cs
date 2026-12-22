using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Leads.Domain;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Leads.Application.Renewals;

/// <summary>
/// <c>POST /memberships/{id}/follow-ups</c> (desk): records a renewal call. "contacted" and "will_renew" stay open;
/// other outcomes are closed at once. Earlier open follow-ups are closed unless <c>closePreviousOpen</c> is false.
/// Validation order: outcome, note, membership (404), followUpOn.
/// </summary>
public sealed class CreateFollowUp(ICurrentSession currentSession, IUnitOfWork unitOfWork, IRenewalStore store, IAuditWriter audit, IClock clock)
{
    public Task<FollowUpCreated> ExecuteAsync(string membershipId, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var outcome = Input.RequiredString(Input.Get(input, "outcome"), "outcome", 64);
        var note = Input.Optional(Input.Get(input, "note"), "note", 1000) ?? string.Empty;
        var status = RenewalRules.KeepsOpen(outcome) ? "open" : "closed";
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                if (!await store.LockMembershipAsync(membershipId, session.BranchId, ct).ConfigureAwait(false))
                {
                    throw Problem.Missing("Membership not found.");
                }

                if (Input.Get(input, "closePreviousOpen")?.ValueKind != JsonValueKind.False)
                {
                    await store.CloseOpenAsync(session.BranchId, membershipId, ct).ConfigureAwait(false);
                }

                var followUp = new FollowUpCreated(ForgeId.New("fu"), membershipId, status, outcome, note);
                var rawFollowUpOn = Input.Get(input, "followUpOn");
                var followUpOn = Input.IsTruthy(rawFollowUpOn) ? Input.Day(rawFollowUpOn, "followUpOn") : null;
                var now = clock.GetCurrentInstant();
                await store.InsertAsync(new NewFollowUp(followUp, session.BranchId, followUpOn, status == "closed" ? now : null, session.UserId, now), ct)
                    .ConfigureAwait(false);
                await audit.WriteAsync("renewal.follow_up_created", "membership", membershipId, cancellationToken: ct).ConfigureAwait(false);
                return followUp;
            },
            cancellationToken);
    }
}
