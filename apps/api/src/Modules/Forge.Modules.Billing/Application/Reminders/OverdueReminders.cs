using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Billing.Application.Reminders;

/// <summary><c>POST /billing/overdue-reminders</c>.</summary>
public sealed record OverdueReminderRun(string GymDay, string Channel, int Queued);

public interface IOverdueReminderStore
{
    /// <summary>
    /// Queues one <c>invoice_overdue</c> reminder per unpaid invoice past its due date whose member opted in to the
    /// channel; an invoice already queued for this channel and day is skipped. Returns how many were queued.
    /// </summary>
    Task<int> QueueAsync(string branchId, string gymDay, string channel, string createdBy, CancellationToken cancellationToken);
}

/// <summary>The overdue invoice reminder run (WF-19, renewals.ts): a manual management action that is safe to repeat.</summary>
public sealed class OverdueReminders(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IOverdueReminderStore store,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    public static readonly IReadOnlyList<string> Channels = ["sms", "whatsapp", "email"];

    public async Task<OverdueReminderRun> RunAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var channel = Input.Choice(Input.Get(input, "channel"), "channel", Channels);
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        await throttle.HitAsync("overdue-reminders", branch.Id, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var queued = await store.QueueAsync(branch.Id, today, channel, actor.UserId, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "reminder.overdue_run", "branch", branch.Id, new Dictionary<string, object?> { ["channel"] = channel, ["queued"] = queued }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return new OverdueReminderRun(today, channel, queued);
            },
            cancellationToken).ConfigureAwait(false);
    }
}
