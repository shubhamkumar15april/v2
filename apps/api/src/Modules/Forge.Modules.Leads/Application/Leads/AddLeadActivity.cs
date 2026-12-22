using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary>
/// <c>POST /leads/{id}/activities</c> (desk): logs a call, visit or note. The lead is looked up first, then type and
/// note are validated. Not audited and not in a transaction, as in the BFF.
/// </summary>
public sealed class AddLeadActivity(ICurrentSession currentSession, ILeadStore store, IClock clock)
{
    public async Task<LeadActivityCreated> ExecuteAsync(string id, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var lead = await store.GetAsync(id, session.BranchId, forUpdate: false, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing(LeadActivities.NotFound);
        var type = Input.RequiredString(Input.Get(input, "type"), "type", 64);
        var note = Input.RequiredString(Input.Get(input, "note"), "note", 1000);
        return await LeadActivities.AppendAsync(store, session, lead.Id, type, note, clock, cancellationToken).ConfigureAwait(false);
    }
}
