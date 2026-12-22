using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Integrations.Domain;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Integrations.Application;

/// <summary>GET/POST /integrations/reminders and POST /integrations/reminders/dispatch (integrations.ts).</summary>
public sealed class Reminders(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IMemberRecords members,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IIntegrationStore store,
    ReminderDispatcher dispatcher)
{
    private static readonly string[] Channels = ["sms", "whatsapp", "email"];

    public async Task<ReminderList> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("status", "channel", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var status = IntegrationInput.OptionalQuery(query.Get("status"), "status", 32);
        var channel = IntegrationInput.OptionalQuery(query.Get("channel"), "channel", 16);
        var limit = Input.Limit(query.Get("limit"), 100, 100);
        return new ReminderList(await store.RemindersAsync(branch.Id, status, channel, limit, cancellationToken).ConfigureAwait(false));
    }

    /// <summary>Returns <see cref="ReminderQueued"/> (201) or <see cref="ReminderDeduplicated"/> (200) for a replayed idempotency key.</summary>
    public async Task<object> EnqueueAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var memberId = Input.RequiredString(Input.Get(input, "memberId"), "memberId", 64);
        var channel = Input.Choice(Input.Get(input, "channel"), "channel", Channels);
        var templateKey = Input.RequiredString(Input.Get(input, "templateKey"), "templateKey", 64);
        var idempotencyKey = Input.Optional(Input.Get(input, "idempotencyKey"), "idempotencyKey", 128);
        var payload = Input.Get(input, "payload");
        var payloadJson = Input.IsNullish(payload) ? "{}" : Input.RequireObject(payload!.Value).GetRawText();

        var member = await members.FindAsync(memberId, forUpdate: false, active: false, cancellationToken).ConfigureAwait(false);
        if (member.Status == "anonymized")
        {
            throw Problem.Conflict("Cannot send reminders to an anonymized member.");
        }

        var consent = await store.ConsentAsync(branch.Id, member.Id, cancellationToken).ConfigureAwait(false);
        var optedIn = channel switch
        {
            "sms" => consent?.SmsOptIn == true,
            "whatsapp" => consent?.WhatsappOptIn == true,
            _ => consent?.EmailOptIn == true,
        };
        var recipient = channel == "email" ? member.Email ?? string.Empty : member.Phone ?? string.Empty;
        if (recipient.Length == 0)
        {
            throw Problem.Invalid($"Member does not have a {(channel == "email" ? "valid email address" : "phone number")} on file.");
        }

        var jobId = ForgeId.New("rem");
        var status = optedIn ? "queued" : "skipped_opt_out";
        return await unitOfWork.InTransactionAsync<object>(
            async ct =>
            {
                var inserted = await store.InsertReminderAsync(
                    new ReminderWrite(
                        jobId, branch.Id, member.Id, channel, templateKey, recipient, payloadJson, status,
                        optedIn ? null : $"Member has not opted in to {channel} notifications.", idempotencyKey, actor.UserId),
                    ct).ConfigureAwait(false);
                if (!inserted)
                {
                    return new ReminderDeduplicated(true, idempotencyKey);
                }

                await audit.WriteAsync(
                    "reminder.enqueued",
                    "reminder_job",
                    jobId,
                    new Dictionary<string, object?> { ["memberId"] = member.Id, ["channel"] = channel, ["templateKey"] = templateKey, ["status"] = status },
                    cancellationToken: ct).ConfigureAwait(false);
                return new ReminderQueued(jobId, status, optedIn, recipient);
            },
            cancellationToken).ConfigureAwait(false);
    }

    public async Task<ReminderDispatch> DispatchAsync(CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        await throttle.HitAsync("reminder-dispatch", branch.Id, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        return await dispatcher.DispatchAsync(branch.Id, actor.BranchId, actor: null, cancellationToken).ConfigureAwait(false)
            ?? throw new ForgeProblemException(
                409, "messaging-not-configured", "Configure and enable an HTTPS messaging gateway in Settings -> Integrations first.");
    }
}
