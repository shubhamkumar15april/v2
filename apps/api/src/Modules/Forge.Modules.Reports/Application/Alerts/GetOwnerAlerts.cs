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

/// <summary>
/// One daily job of the branch: <c>ok</c>, <c>failing</c> (its newest run failed for some or all) or <c>late</c> (no success
/// for 26 hours). <paramref name="LastError"/> holds SQLSTATE codes and record ids only.
/// </summary>
public sealed record BackgroundJob(string Job, string State, string? LastSucceededAt, string? LastError);

public sealed record TroubledJob(string BranchId, string Job, string State, string? LastError);

/// <summary><paramref name="Count"/> is how many need somebody to look; the list always holds every job.</summary>
public sealed record BackgroundJobsAlert(int Count, IReadOnlyList<BackgroundJob> Items);

/// <summary><c>GET /alerts</c>: the counts are complete, each list holds the first five.</summary>
public sealed record OwnerAlerts(
    string GymDay,
    string Currency,
    ExpiringPlansAlert ExpiringPlans,
    OverdueDuesAlert OverdueDues,
    InactiveMembersAlert InactiveMembers,
    FailedPaymentsAlert FailedPayments,
    BackgroundJobsAlert BackgroundJobs);

/// <summary>The groups of <see cref="OwnerAlerts"/>.</summary>
public sealed record AlertGroups(
    ExpiringPlansAlert ExpiringPlans, OverdueDuesAlert OverdueDues, InactiveMembersAlert InactiveMembers, FailedPaymentsAlert FailedPayments,
    BackgroundJobsAlert BackgroundJobs);

/// <summary>Alert reads (alerts.ts SQL), all scoped to one branch.</summary>
public interface IAlertStore
{
    /// <summary>
    /// In one statement: active memberships ending inside the renewal window that nobody renewed or cancelled yet; unpaid
    /// invoices past their due date (the rule of the overdue reminder run); members without a plan covering the day, by the
    /// access status the Members list filters on; and gateway payment events of the last <paramref name="days"/> days that
    /// failed or matched no open invoice; and the state of the branch's daily jobs.
    /// </summary>
    Task<AlertGroups> ReadAsync(string branchId, string gymDay, int sample, int days, CancellationToken cancellationToken);

    /// <summary>The daily jobs of every branch that are late or failing.</summary>
    Task<IReadOnlyList<TroubledJob>> TroubledJobsAsync(CancellationToken cancellationToken);
}

/// <summary>Owner and manager alerts (alerts.ts): read-only, computed on request from the tables behind the linked screens.</summary>
public sealed class GetOwnerAlerts(ICurrentSession currentSession, IAlertStore store, IClock clock)
{
    private const int Sample = 5;
    private const int FailedPaymentDays = 7;

    public async Task<OwnerAlerts> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var session = currentSession.Require();
        var today = GymCalendar.GymDay(session.BranchTimeZone, clock.GetCurrentInstant());
        var found = await store.ReadAsync(session.BranchId, today, Sample, FailedPaymentDays, cancellationToken).ConfigureAwait(false);
        return new OwnerAlerts(
            today, session.BranchCurrency, found.ExpiringPlans, found.OverdueDues, found.InactiveMembers, found.FailedPayments, found.BackgroundJobs);
    }
}
