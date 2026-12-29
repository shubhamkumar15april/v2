using System.Diagnostics;
using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Modules.Integrations.Domain;
using NodaTime;

namespace Forge.Modules.Integrations.Application;

/// <summary>
/// Sends one branch's due reminders (25 per pass) through its signed messaging relay: the body of
/// <c>POST /integrations/reminders/dispatch</c> (integrations.ts), shared with <see cref="ReminderDispatchTask"/>.
/// Failed deliveries are rescheduled with backoff until <c>max_attempts</c>, then marked failed. A gateway that cannot be
/// reached ends the pass: the rest is given back for the next one instead of waiting eight seconds each.
/// </summary>
public sealed class ReminderDispatcher(IAuditWriter audit, IProviderConnectivity connectivity, IIntegrationStore store, IClock clock)
{
    /// <summary>The longest one pass keeps sending; a slow gateway gets the rest in the next pass.</summary>
    private static readonly TimeSpan SendingBudget = TimeSpan.FromSeconds(60);

    private static readonly JsonWriterOptions WriterOptions = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>
    /// Returns null when the branch has no enabled HTTPS messaging gateway with a secret. <paramref name="auditEntityId"/>
    /// is the audited branch id (the session's for a desk request); <paramref name="actor"/> null means the current session.
    /// <paramref name="maxAgeHours"/> leaves reminders queued longer ago for a person to send. <paramref name="accountsOnly"/>
    /// leaves members in peace outside the branch's sending hours.
    /// </summary>
    public async Task<ReminderDispatch?> DispatchAsync(string branchId, string? auditEntityId, AuditActor? actor, CancellationToken cancellationToken, int? maxAgeHours = null, bool accountsOnly = false)
    {
        var connector = await store.ProviderAsync(branchId, "messaging", forUpdate: false, cancellationToken).ConfigureAwait(false);
        if (connector is not { Enabled: true, EndpointUrl: { } endpoint, SecretCiphertext: { } ciphertext })
        {
            return null;
        }

        var secret = connectivity.UnprotectSecret(ciphertext, $"provider:{branchId}:messaging");
        await connectivity.AssertSafeTargetAsync(endpoint, cancellationToken).ConfigureAwait(false);

        // Consent is checked again at sending time: a member may have opted out after the message was queued.
        var skipped = await store.SkipOptedOutRemindersAsync(branchId, cancellationToken).ConfigureAwait(false);
        var due = await store.DueRemindersAsync(branchId, maxAgeHours, accountsOnly, cancellationToken).ConfigureAwait(false);
        int sent = 0, retried = 0, failed = 0;
        string? lastError = null;
        var started = Stopwatch.GetTimestamp();
        for (var index = 0; index < due.Count; index++)
        {
            var job = due[index];
            var reached = true;
            var attempt = job.AttemptCount + 1;
            try
            {
                var timestamp = (clock.GetCurrentInstant().ToUnixTimeMilliseconds() / 1000).ToString(CultureInfo.InvariantCulture);
                var deliveryId = await connectivity.DeliverAsync(
                    new MessagingDelivery(endpoint, connector.Provider, secret, Body(job), timestamp), cancellationToken).ConfigureAwait(false);
                var id = deliveryId ?? $"msg_{job.Id}";
                await store.MarkReminderSentAsync(job.Id, attempt, id.Length > 128 ? id[..128] : id, cancellationToken).ConfigureAwait(false);
                sent += 1;
            }
            catch (MessagingDeliveryException ex)
            {
                // A gateway that answered with an error has no inner exception (IProviderConnectivity.DeliverAsync).
                reached = ex.InnerException is null;
                var exhausted = attempt >= job.MaxAttempts;
                lastError = connectivity.Redact(ex.Message, [secret]);
                await store.MarkReminderFailedAsync(
                    job.Id,
                    exhausted ? "failed" : "retry_scheduled",
                    attempt,
                    RetryBackoff.Seconds(attempt),
                    lastError,
                    cancellationToken).ConfigureAwait(false);
                if (exhausted)
                {
                    failed += 1;
                }
                else
                {
                    retried += 1;
                }
            }

            if (index + 1 < due.Count && (!reached || Stopwatch.GetElapsedTime(started) >= SendingBudget))
            {
                await store.ReleaseRemindersAsync([.. due.Skip(index + 1).Select(left => left.Id)], cancellationToken).ConfigureAwait(false);
                break;
            }
        }

        var processed = sent + retried + failed;

        // One accepted message proves the gateway works; when none was accepted the connection shows why.
        if (sent > 0)
        {
            await store.TouchProviderAsync(branchId, "messaging", clearError: true, cancellationToken).ConfigureAwait(false);
        }
        else if (lastError is not null)
        {
            await store.ProviderFailedAsync(branchId, "messaging", lastError, cancellationToken).ConfigureAwait(false);
        }

        await audit.WriteAsync(
            "reminder.batch_dispatched",
            "branch",
            auditEntityId ?? branchId,
            new Dictionary<string, object?> { ["processed"] = processed, ["sent"] = sent, ["retried"] = retried, ["failed"] = failed, ["skipped"] = skipped },
            actor,
            cancellationToken).ConfigureAwait(false);
        return new ReminderDispatch(processed, sent, retried, failed, skipped);
    }

    /// <summary>The relay body exactly as <c>JSON.stringify</c> writes it (compact, payload keys in stored order).</summary>
    private static string Body(DueReminder job)
    {
        using var payload = JsonDocument.Parse(job.PayloadJson);
        using var buffer = new MemoryStream();
        using (var writer = new Utf8JsonWriter(buffer, WriterOptions))
        {
            writer.WriteStartObject();
            writer.WriteString("jobId", job.Id);
            writer.WriteString("channel", job.Channel);
            writer.WriteString("recipient", job.Recipient);
            writer.WriteString("templateKey", job.TemplateKey);
            writer.WritePropertyName("payload");
            payload.RootElement.WriteTo(writer);
            writer.WriteEndObject();
        }

        return System.Text.Encoding.UTF8.GetString(buffer.ToArray());
    }
}
