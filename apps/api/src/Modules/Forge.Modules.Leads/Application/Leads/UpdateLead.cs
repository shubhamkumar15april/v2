using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary><c>PATCH /leads/{id}</c> (desk, If-Match): contact details, source and follow-up day. The stage moves only through <c>/stage</c>.</summary>
public sealed class UpdateLead(
    ICurrentSession currentSession, IBranchDirectory branches, IUnitOfWork unitOfWork, ILeadStore store, IPersonDetailsStore personDetails,
    MoveLead moveLead, IAuditWriter audit, IClock clock)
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
                    if (!Input.IsNullish(Input.Get(input, "stage")))
                    {
                        return await moveLead.ExecuteAsync(current, input, ct).ConfigureAwait(false);
                    }

                    var values = LeadInput.Read(
                        input, current, branch.DefaultCountryCode, GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant()));
                    var lead = new LeadSaved(
                        current.Id, values.FirstName, values.LastName, values.Phone, values.Email, values.Source, current.Stage, current.Version + 1);
                    await store.UpdateAsync(lead, values.FollowUpOn, ct).ConfigureAwait(false);
                    await personDetails.SaveAsync(PersonRecord.Lead, lead.Id, values.Details, ct).ConfigureAwait(false);
                    await audit.WriteAsync("lead.updated", "lead", lead.Id, cancellationToken: ct).ConfigureAwait(false);
                    return lead;
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
