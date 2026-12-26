using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary><c>POST /leads</c> (desk): a new lead in stage <c>new</c>, owned by the creator, with a "created" activity.</summary>
public sealed class CreateLead(
    ICurrentSession currentSession, IBranchDirectory branches, IUnitOfWork unitOfWork, ILeadStore store,
    IPersonDetailsStore personDetails, IAuditWriter audit, IClock clock)
{
    public async Task<LeadSaved> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var values = LeadInput.Read(
                        input, null, branch.DefaultCountryCode, GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant()));
                    var lead = new LeadSaved(ForgeId.New("ld"), values.FirstName, values.LastName, values.Phone, values.Email, values.Source, "new", 1);
                    await store.InsertAsync(lead, session.BranchId, values.FollowUpOn, session.UserId, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                    await LeadActivities.AppendAsync(store, session, lead.Id, "created", $"Stage: new ({lead.Source})", clock, ct).ConfigureAwait(false);
                    await personDetails.SaveAsync(PersonRecord.Lead, lead.Id, values.Details, ct).ConfigureAwait(false);
                    await audit.WriteAsync("lead.created", "lead", lead.Id, cancellationToken: ct).ConfigureAwait(false);
                    return lead;
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
