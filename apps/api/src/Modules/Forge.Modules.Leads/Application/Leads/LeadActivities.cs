using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Identity;
using NodaTime;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary><c>activity()</c> in leads.ts: appends one row to the lead's timeline.</summary>
internal static class LeadActivities
{
    public const string NotFound = "Lead not found.";

    public static async Task<LeadActivityCreated> AppendAsync(
        ILeadStore store, AuthenticatedSession session, string leadId, string type, string note, IClock clock, CancellationToken cancellationToken)
    {
        var occurredAt = clock.GetCurrentInstant();
        var activity = new LeadActivityCreated(ForgeId.New("la"), type, note, JsTimestamp.Format(occurredAt));
        await store.InsertActivityAsync(activity.Id, session.BranchId, leadId, type, note, occurredAt, session.UserId, cancellationToken).ConfigureAwait(false);
        return activity;
    }
}
