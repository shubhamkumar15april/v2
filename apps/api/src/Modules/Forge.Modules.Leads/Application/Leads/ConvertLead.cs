using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary>
/// <c>POST /leads/{id}/convert</c> (desk, Idempotency-Key required): links the lead to the existing member with the same
/// phone (only once the desk confirms that member, 409 <c>existing-member-phone-match</c> otherwise) or creates a new
/// member from the lead, then marks the lead won. Converting a converted lead returns its member again.
/// </summary>
public sealed class ConvertLead(
    ICurrentSession currentSession, IIdempotencyService idempotency, ILeadStore store, IMemberRecords members, IAuditWriter audit, IClock clock)
{
    private const string PhoneMatch = "existing-member-phone-match";

    public Task<IdempotentResponse> ExecuteAsync(string id, JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        Input.RequireObject(input);
        var confirmed = Input.Optional(Input.Get(input, "confirmExistingMemberId"), "confirmExistingMemberId", 64);
        return idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            input,
            async ct =>
            {
                var lead = await store.GetAsync(id, session.BranchId, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing(LeadActivities.NotFound);
                if (lead.ConvertedMemberId is { } converted)
                {
                    return new IdempotentResponse(200, new LeadConverted(lead.Id, converted, false));
                }

                var matches = await store.MatchingMembersAsync(session.BranchId, lead.Phone, ct).ConfigureAwait(false);
                var selected = matches.FirstOrDefault(match => match.Id == confirmed);
                if (matches.Count > 0 && selected is null)
                {
                    throw Problem.Conflict($"Phone matches existing member {matches[0].MemberCode}. Confirm the member before linking.", PhoneMatch);
                }

                if (confirmed is not null && selected is null)
                {
                    throw Problem.Invalid("The confirmed member does not match this lead.");
                }

                var (memberId, phone) = selected is not null
                    ? await LinkAsync(selected.Id, ct).ConfigureAwait(false)
                    : await CreateAsync(lead, ct).ConfigureAwait(false);
                if (phone != lead.Phone)
                {
                    throw Problem.Conflict("The linked member phone has changed.", PhoneMatch);
                }

                await store.ConvertAsync(lead.Id, memberId, ct).ConfigureAwait(false);
                await LeadActivities.AppendAsync(
                        store, session, lead.Id, "converted", selected is not null ? $"Linked to existing member {memberId}" : $"Created new member {memberId}",
                        clock, ct)
                    .ConfigureAwait(false);
                await audit.WriteAsync(
                        "lead.converted", "lead", lead.Id,
                        new Dictionary<string, object?> { ["memberId"] = memberId, ["linkedExisting"] = selected is not null }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return new IdempotentResponse(200, new LeadConverted(lead.Id, memberId, selected is not null));
            },
            cancellationToken);
    }

    private async Task<(string Id, string? Phone)> LinkAsync(string memberId, CancellationToken ct)
    {
        var member = await members.FindAsync(memberId, forUpdate: true, active: true, ct).ConfigureAwait(false);
        return (member.Id, member.Phone);
    }

    private async Task<(string Id, string? Phone)> CreateAsync(LeadRecord lead, CancellationToken ct)
    {
        var body = JsonSerializer.SerializeToElement(
            new Dictionary<string, object?>
            {
                ["firstName"] = lead.FirstName,
                ["lastName"] = lead.LastName,
                ["phone"] = lead.Phone,
                ["email"] = lead.Email,
                ["details"] = lead.Details,
            },
            JsonSerializerOptions.Web);
        var member = await members.CreateAsync(body, ct).ConfigureAwait(false);
        return (member.Id, member.Phone);
    }
}
