using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Leads.Domain;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary>
/// <c>POST /leads/{id}/stage</c> (desk): moves the lead along the funnel (409 <c>invalid-stage-transition</c> otherwise).
/// A lost reason is required for <c>lost</c>; <c>trialAt</c> is kept unless a new one is sent. No If-Match, as in the BFF.
/// </summary>
public sealed class MoveLead(ICurrentSession currentSession, IUnitOfWork unitOfWork, ILeadStore store, IAuditWriter audit, IClock clock)
{
    public Task<LeadStageChanged> ExecuteAsync(string id, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var stage = Input.Choice(Input.Get(input, "stage"), "stage", LeadStages.All);
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var lead = await store.GetAsync(id, session.BranchId, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing(LeadActivities.NotFound);
                if (!LeadStages.CanMove(lead.Stage, stage))
                {
                    throw Problem.Conflict($"Lead stage transition '{lead.Stage}' to '{stage}' is not permitted.", "invalid-stage-transition");
                }

                var reason = stage == "lost" ? Input.RequiredString(Input.Get(input, "lostReason"), "lostReason", 500) : null;
                var rawTrialAt = Input.Get(input, "trialAt");
                var trialAt = Input.IsTruthy(rawTrialAt)
                    ? JsTimestamp.Parse(Input.Instant(rawTrialAt, "trialAt"))
                    : lead.TrialAt is null ? (Instant?)null : JsTimestamp.Parse(lead.TrialAt);
                await store.MoveAsync(lead.Id, stage, reason, trialAt, ct).ConfigureAwait(false);
                await LeadActivities.AppendAsync(store, session, lead.Id, "stage_changed", $"{lead.Stage} -> {stage}", clock, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                        "lead.stage_changed", "lead", lead.Id, new Dictionary<string, object?> { ["from"] = lead.Stage, ["to"] = stage }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return new LeadStageChanged(lead.Id, stage, lead.Version + 1);
            },
            cancellationToken);
    }
}
