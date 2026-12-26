using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Leads.Domain;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary>
/// <c>PATCH /leads/{id}</c> with a <c>stage</c>: moves the lead along the funnel (409 <c>invalid-stage-transition</c> otherwise).
/// A lost reason is required for <c>lost</c>; <c>trialAt</c> is kept unless a new one is sent. Nothing else changes.
/// </summary>
public sealed class MoveLead(ICurrentSession currentSession, ILeadStore store, IAuditWriter audit, IClock clock)
{
    /// <summary>Runs inside the caller's transaction, on the row it locked.</summary>
    public async Task<LeadSaved> ExecuteAsync(LeadRecord lead, JsonElement input, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(lead);
        var session = currentSession.Require();
        var stage = Input.Choice(Input.Get(input, "stage"), "stage", LeadStages.All);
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
        return new LeadSaved(lead.Id, lead.FirstName, lead.LastName, lead.Phone, lead.Email, lead.Source, stage, lead.Version + 1);
    }
}
