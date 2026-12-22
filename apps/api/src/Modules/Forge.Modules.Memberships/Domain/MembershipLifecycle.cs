using NodaTime;

namespace Forge.Modules.Memberships.Domain;

/// <summary>A member's membership row, mutated by the planner as transitions are applied.</summary>
public sealed class MembershipState(string id, string status, LocalDate startDate, LocalDate endDate, LocalDate? cancelEffectiveDate)
{
    public string Id { get; } = id;

    public string Status { get; set; } = status;

    public LocalDate StartDate { get; } = startDate;

    public LocalDate EndDate { get; set; } = endDate;

    public LocalDate? CancelEffectiveDate { get; } = cancelEffectiveDate;
}

/// <summary>A freeze row, mutated by the planner.</summary>
public sealed class FreezeState(string id, string membershipId, string status, LocalDate startDate, LocalDate? plannedResumeDate, int? remainingDays)
{
    public string Id { get; } = id;

    public string MembershipId { get; } = membershipId;

    public string Status { get; set; } = status;

    public LocalDate StartDate { get; } = startDate;

    public LocalDate? PlannedResumeDate { get; } = plannedResumeDate;

    public int? RemainingDays { get; set; } = remainingDays;
}

/// <summary>One state change the store must apply, in plan order.</summary>
public abstract record LifecycleTransition(string MembershipId);

/// <summary><c>cancel_membership(..., effective, day at branch midnight, actor NULL)</c>.</summary>
public sealed record CancelTransition(string MembershipId, LocalDate Effective, LocalDate CutoffDay) : LifecycleTransition(MembershipId);

public sealed record ActivateTransition(string MembershipId, LocalDate EventDay) : LifecycleTransition(MembershipId);

public sealed record FreezeTransition(string MembershipId, string FreezeId, int RemainingDays, LocalDate EventDay) : LifecycleTransition(MembershipId);

public sealed record ResumeTransition(string MembershipId, string FreezeId, LocalDate ResumedOn, LocalDate NewEndDate) : LifecycleTransition(MembershipId);

public sealed record ExpireTransition(string MembershipId, LocalDate EventDay) : LifecycleTransition(MembershipId);

/// <summary>
/// The decision logic of <c>forge.reconcile_member()</c> (20261207000400_membership_lifecycle.sql) as a pure planner.
/// Repeatedly takes the earliest due day up to <c>today</c> and applies, in this order: cancellations whose effective
/// date has come, scheduled starts, scheduled freezes, freeze resumes, then expiries (after the branch's
/// <c>graceDays</c>, migration 20261221000200). Each step sees the effect of the
/// previous ones, and each step's candidates are chosen before it changes anything, exactly like the SQL loops.
/// </summary>
public static class MembershipLifecycle
{
    private static readonly HashSet<string> Open = ["active", "scheduled", "frozen"];

    /// <summary>Guard against a malformed row set that never stops being due (the SQL loop would spin forever).</summary>
    private const int MaxRounds = 10_000;

    public static IReadOnlyList<LifecycleTransition> Plan(IReadOnlyList<MembershipState> memberships, IReadOnlyList<FreezeState> freezes, LocalDate today, int graceDays = 0)
    {
        ArgumentNullException.ThrowIfNull(memberships);
        ArgumentNullException.ThrowIfNull(freezes);
        var byId = memberships.ToDictionary(m => m.Id, StringComparer.Ordinal);
        var plan = new List<LifecycleTransition>();

        for (var round = 0; ; round++)
        {
            if (round == MaxRounds)
            {
                throw new InvalidOperationException("Membership lifecycle did not settle; check the member's memberships and freezes.");
            }

            var due = NextDueDay(memberships, freezes, byId, today, graceDays);
            if (due is not { } day)
            {
                return plan;
            }

            foreach (var m in memberships.Where(m => Open.Contains(m.Status) && m.CancelEffectiveDate <= day).OrderBy(m => m.Id, StringComparer.Ordinal).ToList())
            {
                var effective = m.CancelEffectiveDate!.Value;
                m.Status = "cancelled";
                m.EndDate = LocalDate.Max(m.StartDate, LocalDate.Min(m.EndDate, effective));
                foreach (var f in freezes.Where(f => f.MembershipId == m.Id && f.Status is "scheduled" or "active"))
                {
                    f.Status = "cancelled";
                }

                plan.Add(new CancelTransition(m.Id, effective, day));
            }

            foreach (var m in memberships.Where(m => m.Status == "scheduled" && m.StartDate <= day).OrderBy(m => m.Id, StringComparer.Ordinal).ToList())
            {
                m.Status = "active";
                plan.Add(new ActivateTransition(m.Id, m.StartDate));
            }

            var toFreeze = freezes
                .Where(f => f.Status == "scheduled" && byId.TryGetValue(f.MembershipId, out var m) && m.Status == "active" && f.StartDate <= day && f.StartDate <= m.EndDate)
                .OrderBy(f => f.Id, StringComparer.Ordinal)
                .Select(f => (Freeze: f, EndDate: byId[f.MembershipId].EndDate))
                .ToList();
            foreach (var (f, endDate) in toFreeze)
            {
                var remaining = Period.Between(f.StartDate, endDate, PeriodUnits.Days).Days + 1;
                f.Status = "active";
                f.RemainingDays = remaining;
                byId[f.MembershipId].Status = "frozen";
                plan.Add(new FreezeTransition(f.MembershipId, f.Id, remaining, f.StartDate));
            }

            var toResume = freezes
                .Where(f => f.Status == "active" && byId.TryGetValue(f.MembershipId, out var m) && m.Status == "frozen" && f.PlannedResumeDate <= day)
                .OrderBy(f => f.Id, StringComparer.Ordinal)
                .ToList();
            foreach (var f in toResume)
            {
                var resumeOn = f.PlannedResumeDate!.Value;
                var remaining = f.RemainingDays ?? throw new InvalidOperationException($"Active freeze {f.Id} has no remaining days.");
                var newEnd = resumeOn.PlusDays(remaining - 1);
                f.Status = "resumed";
                var membership = byId[f.MembershipId];
                membership.Status = "active";
                membership.EndDate = newEnd;
                plan.Add(new ResumeTransition(f.MembershipId, f.Id, resumeOn, newEnd));
            }

            foreach (var m in memberships.Where(m => m.Status == "active" && m.EndDate.PlusDays(graceDays) < day).OrderBy(m => m.Id, StringComparer.Ordinal).ToList())
            {
                m.Status = "expired";
                plan.Add(new ExpireTransition(m.Id, m.EndDate.PlusDays(graceDays + 1)));
            }
        }
    }

    private static LocalDate? NextDueDay(IReadOnlyList<MembershipState> memberships, IReadOnlyList<FreezeState> freezes, Dictionary<string, MembershipState> byId, LocalDate today, int graceDays)
    {
        var candidates = new List<LocalDate>();
        candidates.AddRange(memberships.Where(m => Open.Contains(m.Status) && m.CancelEffectiveDate is not null).Select(m => m.CancelEffectiveDate!.Value));
        candidates.AddRange(memberships.Where(m => m.Status == "scheduled").Select(m => m.StartDate));
        candidates.AddRange(memberships.Where(m => m.Status == "active").Select(m => m.EndDate.PlusDays(graceDays + 1)));
        foreach (var f in freezes)
        {
            if (!byId.TryGetValue(f.MembershipId, out var m))
            {
                continue;
            }

            if (f.Status == "scheduled" && m.Status == "active" && f.StartDate <= m.EndDate)
            {
                candidates.Add(f.StartDate);
            }
            else if (f.Status == "active" && m.Status == "frozen" && f.PlannedResumeDate is { } resume)
            {
                candidates.Add(resume);
            }
        }

        var due = candidates.Where(d => d <= today).ToList();
        return due.Count == 0 ? null : due.Min();
    }
}
