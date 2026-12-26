using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Reports.Application.Alerts;

public sealed record ExpiringPlan(string MembershipId, string MemberId, string MemberCode, string MemberName, string PlanName, string EndDate);

public sealed record ExpiringPlansAlert(int Count, int WindowDays, IReadOnlyList<ExpiringPlan> Items);

public sealed record OverdueInvoice(
    string InvoiceId, string InvoiceNumber, string MemberId, string MemberCode, string MemberName, string DueDate, long OutstandingMinor, string Currency);

public sealed record OverdueDuesAlert(int Count, long OutstandingMinor, IReadOnlyList<OverdueInvoice> Items);

public sealed record InactiveMembersAlert(int Count, int Expired, int Frozen, int NoPlan);

/// <summary><paramref name="ReceivedAt"/> is the text PostgreSQL writes inside JSON, as the BFF returns it.</summary>
public sealed record FailedPayment(string Id, string EventType, string ReconciliationStatus, long? AmountMinor, string? Currency, string ReceivedAt);

public sealed record FailedPaymentsAlert(int Count, int Days, IReadOnlyList<FailedPayment> Items);

/// <summary><c>GET /alerts</c>: the counts are complete, each list holds the first five.</summary>
public sealed record OwnerAlerts(
    string GymDay,
    string Currency,
    ExpiringPlansAlert ExpiringPlans,
    OverdueDuesAlert OverdueDues,
    InactiveMembersAlert InactiveMembers,
    FailedPaymentsAlert FailedPayments);

/// <summary>Alert reads (alerts.ts SQL), all scoped to one branch.</summary>
public interface IAlertStore
{
    /// <summary>Active memberships ending inside the renewal window that nobody renewed or cancelled yet.</summary>
    Task<ExpiringPlansAlert> ExpiringPlansAsync(string branchId, string gymDay, int sample, CancellationToken cancellationToken);

    /// <summary>Unpaid invoices past their due date (the rule of the overdue reminder run).</summary>
    Task<OverdueDuesAlert> OverdueDuesAsync(string branchId, string gymDay, int sample, CancellationToken cancellationToken);

    /// <summary>Members without a plan covering the day, by the access status the Members list filters on.</summary>
    Task<InactiveMembersAlert> InactiveMembersAsync(string branchId, string gymDay, CancellationToken cancellationToken);

    /// <summary>Gateway payment events of the last <paramref name="days"/> days that failed or matched no open invoice.</summary>
    Task<FailedPaymentsAlert> FailedPaymentsAsync(string branchId, int days, int sample, CancellationToken cancellationToken);
}

/// <summary>Owner and manager alerts (alerts.ts): read-only, computed on request from the tables behind the linked screens.</summary>
public sealed class GetOwnerAlerts(IBranchDirectory branches, IAlertStore store, IClock clock)
{
    private const int Sample = 5;
    private const int FailedPaymentDays = 7;

    public async Task<OwnerAlerts> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        return new OwnerAlerts(
            today,
            branch.Currency,
            await store.ExpiringPlansAsync(branch.Id, today, Sample, cancellationToken).ConfigureAwait(false),
            await store.OverdueDuesAsync(branch.Id, today, Sample, cancellationToken).ConfigureAwait(false),
            await store.InactiveMembersAsync(branch.Id, today, cancellationToken).ConfigureAwait(false),
            await store.FailedPaymentsAsync(branch.Id, FailedPaymentDays, Sample, cancellationToken).ConfigureAwait(false));
    }
}
