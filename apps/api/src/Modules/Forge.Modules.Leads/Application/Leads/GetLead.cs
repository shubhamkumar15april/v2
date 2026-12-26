using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary><c>GET /leads/{id}</c> (desk): the lead, its timeline (newest first) and members sharing its phone.</summary>
public sealed class GetLead(ICurrentSession currentSession, ILeadStore store)
{
    public async Task<LeadDetail> ExecuteAsync(string id, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var l = await store.GetAsync(id, session.BranchId, forUpdate: false, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing(LeadActivities.NotFound);
        var activities = await store.ActivitiesAsync(session.BranchId, l.Id, cancellationToken).ConfigureAwait(false);
        var matches = await store.MatchingMembersAsync(session.BranchId, l.Phone, cancellationToken).ConfigureAwait(false);
        return new LeadDetail(
            l.Id, l.FirstName, l.LastName, l.Phone, l.Email, l.Source, l.Stage, l.FollowUpOn, l.OwnerUserId, l.ConvertedMemberId, l.Version,
            l.LostReason, l.TrialAt, l.Details, activities, matches);
    }
}
