using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Integrations.Application;

/// <summary>GET and PUT /members/{id}/messaging-consent (integrations.ts).</summary>
public sealed class MessagingConsents(
    ICurrentSession currentSession,
    IMemberRecords members,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IIntegrationStore store)
{
    public async Task<MessagingConsent> GetAsync(string memberId, QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var member = await members.FindAsync(memberId, forUpdate: false, active: false, cancellationToken).ConfigureAwait(false);
        var row = await store.ConsentAsync(member.BranchId, member.Id, cancellationToken).ConfigureAwait(false);
        return row is null
            ? new MessagingConsent(false, false, false, "default_opt_out", null)
            : new MessagingConsent(row.SmsOptIn, row.WhatsappOptIn, row.EmailOptIn, row.UpdatedSource, JsTimestamp.Format(row.UpdatedAt));
    }

    /// <summary>The member is checked before the body is read, as in the BFF.</summary>
    public async Task<MessagingConsentUpdated> UpdateAsync(
        string memberId, Func<CancellationToken, Task<JsonElement>> readBody, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(readBody);
        var actor = currentSession.Require();
        await CheckAsync(memberId, forUpdate: false, cancellationToken).ConfigureAwait(false);
        var input = await readBody(cancellationToken).ConfigureAwait(false);
        var sms = Input.Get(input, "smsOptIn") is { ValueKind: JsonValueKind.True };
        var whatsapp = Input.Get(input, "whatsappOptIn") is { ValueKind: JsonValueKind.True };
        var email = Input.Get(input, "emailOptIn") is { ValueKind: JsonValueKind.True };
        var source = Input.Optional(Input.Get(input, "source"), "source", 64) ?? "staff_desk";

        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var member = await CheckAsync(memberId, forUpdate: true, ct).ConfigureAwait(false);
                await store.UpsertConsentAsync(member.BranchId, member.Id, sms, whatsapp, email, source, actor.UserId, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "messaging.consent_updated",
                    "member",
                    member.Id,
                    new Dictionary<string, object?> { ["smsOptIn"] = sms, ["whatsappOptIn"] = whatsapp, ["emailOptIn"] = email, ["source"] = source },
                    cancellationToken: ct).ConfigureAwait(false);
                return new MessagingConsentUpdated(member.Id, sms, whatsapp, email, source);
            },
            cancellationToken).ConfigureAwait(false);
    }

    private async Task<MemberRecord> CheckAsync(string memberId, bool forUpdate, CancellationToken cancellationToken)
    {
        var member = await members.FindAsync(memberId, forUpdate, active: false, cancellationToken).ConfigureAwait(false);
        return member.Status == "anonymized" ? throw Problem.Conflict("Anonymized members cannot opt in to messaging.") : member;
    }
}
