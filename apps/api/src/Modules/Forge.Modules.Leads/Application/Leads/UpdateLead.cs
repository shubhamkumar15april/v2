using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary><c>PATCH /leads/{id}</c> (desk, If-Match): contact details, source and follow-up day. The stage moves only through <c>/stage</c>.</summary>
public sealed class UpdateLead(ICurrentSession currentSession, IBranchDirectory branches, IUnitOfWork unitOfWork, ILeadStore store, IAuditWriter audit)
{
    public async Task<LeadSaved> ExecuteAsync(string id, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var current = await store.GetAsync(id, session.BranchId, forUpdate: true, ct).ConfigureAwait(false)
                        ?? throw Problem.Missing(LeadActivities.NotFound);
                    EntityVersion.Match(ifMatch, current.Version);
                    var values = LeadInput.Read(input, current, branch.DefaultCountryCode);
                    var lead = new LeadSaved(
                        current.Id, values.FirstName, values.LastName, values.Phone, values.Email, values.Source, current.Stage, current.Version + 1);
                    await store.UpdateAsync(lead, values.FollowUpOn, ct).ConfigureAwait(false);
                    await audit.WriteAsync("lead.updated", "lead", lead.Id, cancellationToken: ct).ConfigureAwait(false);
                    return lead;
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
