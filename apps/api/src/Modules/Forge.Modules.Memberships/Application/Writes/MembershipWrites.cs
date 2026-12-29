using System.Globalization;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Memberships.Application.Lifecycle;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Memberships.Application.Writes;

public sealed record Enrollment(EnrolledMember Member, MembershipSummary Membership, RecordedInvoice Invoice);

public sealed record Renewal(MembershipSummary Membership, RecordedInvoice Invoice);

/// <summary>The freeze a <c>PATCH /memberships/{id}</c> started or ended.</summary>
public sealed record MembershipFreeze(
    string Id, string Status, string StartDate, string PlannedResumeDate, int RemainingDays, string? ResumedOn, string? NewEndDate);

/// <summary><c>PATCH /memberships/{id}</c>: the membership as it stands after the change.</summary>
public sealed record MembershipChanged(string Id, string Status, string EndDate, bool AutoRenew, MembershipFreeze? Freeze);

public sealed record MembershipCancelled(string Id, string Status, string EndDate, string? CancelEffectiveDate);

public sealed record PreviousMembership(string Id, string Status, string EndDate);

/// <summary><c>POST /memberships/{id}/change-plan</c> (201).</summary>
public sealed record PlanChanged(PreviousMembership PreviousMembership, MembershipSummary Membership, RecordedInvoice Invoice);

/// <summary>A write result with the member page as its location (members.ts <c>created()</c>).</summary>

/// <summary>Port of memberships.ts: enroll, renew, freeze, resume, cancel and change plan.</summary>
public sealed class MembershipWrites(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IMembershipStore store,
    IMembershipLifecycleStore lifecycle,
    IMemberRecords members,
    IInvoiceRecorder invoices,
    ReconcileMember reconcile,
    CancelMembership cancelMembership,
    IIdempotencyService idempotency,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IMemberBiometricSync biometrics,
    IApprovals approvals,
    IClock clock) : IApprovedAction
{
    public string Kind => ApprovalKinds.Discount;

    public async Task<IdempotentResponse> EnrollAsync(JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        Input.RequireObject(input);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var memberId = Input.Optional(Input.Get(input, "memberId"), "memberId", 64);
        var trainerId = Input.Optional(Input.Get(input, "trainerId"), "trainerId", 64);
        var versionId = Input.RequiredString(Input.Get(input, "planVersionId"), "planVersionId", 64);
        var startDate = GymCalendar.ParseDate(Input.Day(Input.Get(input, "startDate"), "startDate"));
        var newMember = Input.Get(input, "member");
        if ((memberId is not null) == Input.IsTruthy(newMember))
        {
            throw Problem.Invalid("Select an existing member or enter the new member's details.");
        }

        var discount = DiscountInput(input);

        var today = Today(branch);
        string? affected = null;
        var response = await idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            input,
            async ct =>
            {
                string id, code, status;
                if (memberId is not null)
                {
                    var m = await members.FindAsync(memberId, forUpdate: true, active: false, ct).ConfigureAwait(false);
                    (id, code, status) = (m.Id, m.MemberCode, m.Status);
                }
                else
                {
                    var m = await members.CreateAsync(Input.RequireObject(newMember!.Value), ct).ConfigureAwait(false);
                    (id, code, status) = (m.Id, m.MemberCode, m.Status);
                }

                if (status == "anonymized")
                {
                    throw Problem.Conflict("Anonymized members cannot be enrolled.");
                }

                if (memberId is not null)
                {
                    await reconcile.ExecuteAsync(branch.Id, memberId, today, branch.TimeZone, ct).ConfigureAwait(false);
                }

                // A new member is saved all the same; only the membership waits.
                var saved = new EnrolledMember(id, code);
                var sale = new DiscountedSale(Enroll, versionId, discount, MemberId: id, StartDate: Text(startDate), TrainerId: trainerId);
                if (await WaitsAsync(branch, id, startDate, sale, ct).ConfigureAwait(false) is { } waiting)
                {
                    return new IdempotentResponse(202, new ApprovalRequested(waiting, saved), $"/members/{id}");
                }

                var (membership, invoice) = await CreateMembershipAsync(branch, id, versionId, startDate, today, null, discount, ct).ConfigureAwait(false);
                if (trainerId is not null)
                {
                    await members.AssignTrainerAsync(id, trainerId, today, ct).ConfigureAwait(false);
                }

                affected = id;
                return new IdempotentResponse(201, new Enrollment(saved, membership, invoice), $"/members/{id}");
            },
            cancellationToken).ConfigureAwait(false);
        await SyncAsync(affected, cancellationToken).ConfigureAwait(false);
        return response;
    }

    public async Task<IdempotentResponse> RenewAsync(string membershipId, JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        Input.RequireObject(input);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = Today(branch);
        var versionId = Input.RequiredString(Input.Get(input, "planVersionId"), "planVersionId", 64);
        var discount = DiscountInput(input);
        string? renewed = null;
        var response = await idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            input,
            async ct =>
            {
                var previous = await LockedMembershipAsync(branch, membershipId, today, ct).ConfigureAwait(false);
                var m = await members.FindAsync(previous.MemberId, forUpdate: false, active: true, ct).ConfigureAwait(false);
                if (await store.RenewalOfAsync(branch.Id, previous.Id, ct).ConfigureAwait(false) is { } existing)
                {
                    return new IdempotentResponse(201, new Renewal(existing.Membership, existing.Invoice), $"/members/{m.Id}");
                }

                var asked = Input.IsTruthy(Input.Get(input, "startDate")) ? Input.Day(Input.Get(input, "startDate"), "startDate") : null;
                var startDate = await RenewalStartAsync(branch, previous, today, asked, ct).ConfigureAwait(false);
                var sale = new DiscountedSale(Renew, versionId, discount, MembershipId: previous.Id, StartDate: asked);
                if (await WaitsAsync(branch, m.Id, startDate, sale, ct).ConfigureAwait(false) is { } waiting)
                {
                    return new IdempotentResponse(202, new ApprovalRequested(waiting), $"/members/{m.Id}");
                }

                var (membership, invoice) = await CreateMembershipAsync(branch, m.Id, versionId, startDate, today, previous.Id, discount, ct).ConfigureAwait(false);
                renewed = m.Id;
                return new IdempotentResponse(201, new Renewal(membership, invoice), $"/members/{m.Id}");
            },
            cancellationToken).ConfigureAwait(false);
        await SyncAsync(renewed, cancellationToken).ConfigureAwait(false);
        return response;
    }

    public async Task<MembershipChanged> FreezeAsync(string membershipId, JsonElement input, CancellationToken cancellationToken)
    {
        Input.RequireObject(input);
        var startDate = GymCalendar.ParseDate(Input.Day(Input.Get(input, "startDate"), "startDate"));
        var plannedResumeDate = GymCalendar.ParseDate(Input.Day(Input.Get(input, "plannedResumeDate"), "plannedResumeDate"));
        var reason = Input.RequiredString(Input.Get(input, "reason"), "reason", 300);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var actor = currentSession.Require();
        var today = Today(branch);
        var (memberId, immediate, body) = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var m = await LockedMembershipAsync(branch, membershipId, today, ct).ConfigureAwait(false);
                if (m.Status != "active" || m.CancelEffectiveDate is not null)
                {
                    throw Problem.Conflict("Cannot freeze this membership.", "freeze-not-allowed");
                }

                if (startDate < today || startDate > m.EndDate || plannedResumeDate <= startDate)
                {
                    throw Problem.Invalid("Invalid freeze date range.");
                }

                var policy = await store.FreezePolicyAsync(branch.Id, m.PlanVersionId, ct).ConfigureAwait(false);
                if (policy is not { FreezeAllowed: true })
                {
                    throw new ForgeProblemException(422, "freeze-not-allowed", "Plan version does not allow freezing.");
                }

                var cap = Math.Min(policy.MaxFreezeDays, policy.BranchMax);
                if (DaysBetween(startDate, plannedResumeDate) > cap)
                {
                    throw new ForgeProblemException(422, "freeze-limit-exceeded", $"Maximum freeze length is {cap.ToString(CultureInfo.InvariantCulture)} days.");
                }

                if (await store.HasLaterAsync(branch.Id, m.MemberId, m.EndDate, ct).ConfigureAwait(false))
                {
                    throw Problem.Conflict("Cannot freeze a membership with a later membership.", "freeze-not-allowed");
                }

                var freezes = await store.FreezesAsync(branch.Id, m.Id, ct).ConfigureAwait(false);
                if (freezes.Any(f => f.Status is "active" or "scheduled"))
                {
                    throw Problem.Conflict("Membership already has a pending freeze.", "freeze-conflict");
                }

                var windowStart = startDate.PlusDays(-364);
                if (freezes.Count(f => f.Status != "cancelled" && f.StartDate >= windowStart && f.StartDate <= startDate) >= 2)
                {
                    throw new ForgeProblemException(422, "freeze-limit-exceeded", "Maximum of two freezes per rolling 365 days.");
                }

                var immediate = startDate == today;
                var data = new MembershipFreeze(
                    ForgeId.New("frz"),
                    immediate ? "active" : "scheduled",
                    Text(startDate),
                    Text(plannedResumeDate),
                    immediate ? DaysBetween(startDate, m.EndDate) + 1 : 0,
                    null,
                    null);
                var now = clock.GetCurrentInstant();
                await store.InsertFreezeAsync(
                    new NewFreeze(data.Id, branch.Id, m.Id, startDate, plannedResumeDate, data.RemainingDays, data.Status, reason, actor.UserId, now),
                    ct).ConfigureAwait(false);
                if (immediate)
                {
                    await store.SetStatusAsync(m.Id, "frozen", ct).ConfigureAwait(false);
                }

                await lifecycle.AppendEventAsync(branch.Id, m.Id, immediate ? "frozen" : "freeze_scheduled", startDate, actor.UserId, now, ct).ConfigureAwait(false);
                await audit.WriteAsync("membership.freeze", "membership", m.Id, cancellationToken: ct).ConfigureAwait(false);
                return (m.MemberId, immediate, await ChangedAsync(m.Id, data, ct).ConfigureAwait(false));
            },
            cancellationToken).ConfigureAwait(false);
        if (immediate)
        {
            await SyncAsync(memberId, cancellationToken).ConfigureAwait(false);
        }

        return body;
    }

    public async Task<MembershipChanged> ResumeAsync(string membershipId, CancellationToken cancellationToken)
    {
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var actor = currentSession.Require();
        var today = Today(branch);
        var (memberId, body) = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var m = await LockedMembershipAsync(branch, membershipId, today, ct).ConfigureAwait(false);
                var freeze = await store.OpenFreezeAsync(branch.Id, m.Id, ct).ConfigureAwait(false);

                // A freeze planned for a later day has changed nothing yet, so calling it off leaves the end date as it is.
                if (m.Status == "active" && freeze is { Status: "scheduled" })
                {
                    await store.CancelFreezeAsync(freeze.Id, ct).ConfigureAwait(false);
                    await lifecycle.AppendEventAsync(branch.Id, m.Id, "freeze_cancelled", today, actor.UserId, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                    await audit.WriteAsync("membership.freeze_cancelled", "membership", m.Id, cancellationToken: ct).ConfigureAwait(false);
                    var calledOff = new MembershipFreeze(
                        freeze.Id, "cancelled", Text(freeze.StartDate), Text(freeze.PlannedResumeDate), freeze.RemainingDays, null, null);
                    return (m.MemberId, await ChangedAsync(m.Id, calledOff, ct).ConfigureAwait(false));
                }

                if (m.Status != "frozen" || freeze is not { Status: "active" })
                {
                    throw Problem.Conflict("Membership does not have an active freeze to resume.");
                }

                var endDate = today.PlusDays(freeze.RemainingDays - 1);
                await store.ResumeAsync(m.Id, freeze.Id, today, endDate, ct).ConfigureAwait(false);
                var payload = JsonSerializer.Serialize(new Dictionary<string, string> { ["oldEndDate"] = Text(m.EndDate), ["newEndDate"] = Text(endDate) });
                await lifecycle.AppendEventAsync(branch.Id, m.Id, "resumed", today, actor.UserId, payload, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                await audit.WriteAsync("membership.resumed", "membership", m.Id, cancellationToken: ct).ConfigureAwait(false);
                var ended = new MembershipFreeze(
                    freeze.Id, "resumed", Text(freeze.StartDate), Text(freeze.PlannedResumeDate), freeze.RemainingDays, Text(today), Text(endDate));
                return (m.MemberId, await ChangedAsync(m.Id, ended, ct).ConfigureAwait(false));
            },
            cancellationToken).ConfigureAwait(false);
        await SyncAsync(memberId, cancellationToken).ConfigureAwait(false);
        return body;
    }

    /// <summary>Reads the membership back after a change, inside the same transaction.</summary>
    internal async Task<MembershipChanged> ChangedAsync(string membershipId, MembershipFreeze? freeze, CancellationToken ct)
    {
        var (status, endDate, autoRenew) = await store.StandingAsync(membershipId, ct).ConfigureAwait(false);
        return new MembershipChanged(membershipId, status, endDate, autoRenew, freeze);
    }

    public async Task<MembershipCancelled> CancelAsync(string membershipId, JsonElement input, CancellationToken cancellationToken)
    {
        Input.RequireObject(input);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var actor = currentSession.Require();
        var today = Today(branch);
        var effective = Input.IsTruthy(Input.Get(input, "effectiveDate"))
            ? GymCalendar.ParseDate(Input.Day(Input.Get(input, "effectiveDate"), "effectiveDate"))
            : today;
        // Owner decision: cancelling needs a typed reason, kept on the audit row (both immediate and scheduled).
        var reason = Input.RequiredString(Input.Get(input, "reason"), "reason", 300);
        var (memberId, immediate, body) = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var m = await LockedMembershipAsync(branch, membershipId, today, ct).ConfigureAwait(false);
                if (m.Status is "cancelled" or "expired")
                {
                    throw Problem.Conflict("Membership is already terminal.");
                }

                if (effective < today && effective < m.StartDate)
                {
                    throw Problem.Invalid("effectiveDate cannot be backdated before the membership start date.");
                }

                var immediate = effective <= today;
                var endDate = m.EndDate;
                if (immediate)
                {
                    endDate = await cancelMembership.ExecuteAsync(branch.Id, m.Id, effective, clock.GetCurrentInstant(), actor.UserId, ct).ConfigureAwait(false)
                        ?? endDate;
                }
                else
                {
                    await store.ScheduleCancelAsync(m.Id, effective, ct).ConfigureAwait(false);
                    await lifecycle.AppendEventAsync(branch.Id, m.Id, "cancel_scheduled", effective, actor.UserId, clock.GetCurrentInstant(), ct)
                        .ConfigureAwait(false);
                }

                await audit.WriteAsync("membership.cancel", "membership", m.Id, new Dictionary<string, object?> { ["reason"] = reason }, cancellationToken: ct)
                    .ConfigureAwait(false);
                var cancelEffective = immediate ? m.CancelEffectiveDate : effective;
                return (m.MemberId, immediate, new MembershipCancelled(
                    m.Id, immediate ? "cancelled" : m.Status, Text(endDate), cancelEffective is { } day ? Text(day) : null));
            },
            cancellationToken).ConfigureAwait(false);
        if (immediate)
        {
            await SyncAsync(memberId, cancellationToken).ConfigureAwait(false);
        }

        return body;
    }

    /// <summary>
    /// Upgrade or downgrade, effective today (WF-11/12): cancels the current membership today and starts one on the chosen
    /// plan with its own invoice. There is no automatic proration; management can credit the unused part as a discount.
    /// </summary>
    public async Task<IdempotentResponse> ChangePlanAsync(string membershipId, JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        Input.RequireObject(input);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = Today(branch);
        var versionId = Input.RequiredString(Input.Get(input, "planVersionId"), "planVersionId", 64);
        var discount = DiscountInput(input);
        string? changed = null;
        var response = await idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            input,
            async ct =>
            {
                var current = await LockedMembershipAsync(branch, membershipId, today, ct).ConfigureAwait(false);
                var m = await members.FindAsync(current.MemberId, forUpdate: false, active: true, ct).ConfigureAwait(false);
                await NeedChangeableAsync(branch, current, versionId, ct).ConfigureAwait(false);
                var sale = new DiscountedSale(Change, versionId, discount, MembershipId: current.Id);
                if (await WaitsAsync(branch, m.Id, today, sale, ct).ConfigureAwait(false) is { } waiting)
                {
                    return new IdempotentResponse(202, new ApprovalRequested(waiting), $"/members/{m.Id}");
                }

                var (membership, invoice) = await SwitchPlanAsync(branch, current, versionId, today, discount, ct).ConfigureAwait(false);
                changed = m.Id;
                return new IdempotentResponse(
                    201, new PlanChanged(new PreviousMembership(current.Id, "cancelled", Text(today)), membership, invoice), $"/members/{m.Id}");
            },
            cancellationToken).ConfigureAwait(false);
        await SyncAsync(changed, cancellationToken).ConfigureAwait(false);
        return response;
    }

    /// <summary>An approved discount: the sale it was for is checked again and made now.</summary>
    public async Task<Func<CancellationToken, Task<object?>>?> CarryOutAsync(JsonElement payload, string askedBy, CancellationToken cancellationToken)
    {
        if (currentSession.Require().BranchClosed)
        {
            throw Problem.BranchClosed();
        }

        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var memberId = await MakeSaleAsync(branch, payload.Deserialize<DiscountedSale>(JsonSerializerOptions.Web)!, Today(branch), cancellationToken)
            .ConfigureAwait(false);
        return async ct =>
        {
            await SyncAsync(memberId, ct).ConfigureAwait(false);
            return null;
        };
    }

    private async Task<string> MakeSaleAsync(BranchInfo branch, DiscountedSale sale, LocalDate today, CancellationToken ct)
    {
        if (sale.Sale == Enroll)
        {
            var enrolled = await members.FindAsync(sale.MemberId!, forUpdate: true, active: false, ct).ConfigureAwait(false);
            if (enrolled.Status == "anonymized")
            {
                throw Problem.Conflict("Anonymized members cannot be enrolled.");
            }

            await reconcile.ExecuteAsync(branch.Id, enrolled.Id, today, branch.TimeZone, ct).ConfigureAwait(false);
            await CreateMembershipAsync(branch, enrolled.Id, sale.VersionId, GymCalendar.ParseDate(sale.StartDate!), today, null, sale.Discount, ct)
                .ConfigureAwait(false);
            if (sale.TrainerId is not null)
            {
                await members.AssignTrainerAsync(enrolled.Id, sale.TrainerId, today, ct).ConfigureAwait(false);
            }

            return enrolled.Id;
        }

        var current = await LockedMembershipAsync(branch, sale.MembershipId!, today, ct).ConfigureAwait(false);
        var m = await members.FindAsync(current.MemberId, forUpdate: false, active: true, ct).ConfigureAwait(false);
        if (sale.Sale == Change)
        {
            await NeedChangeableAsync(branch, current, sale.VersionId, ct).ConfigureAwait(false);
            await SwitchPlanAsync(branch, current, sale.VersionId, today, sale.Discount, ct).ConfigureAwait(false);
            return m.Id;
        }

        if (await store.RenewalOfAsync(branch.Id, current.Id, ct).ConfigureAwait(false) is not null)
        {
            throw Problem.Conflict("This membership has been renewed already.", "renewal-not-allowed");
        }

        var startDate = await RenewalStartAsync(branch, current, today, sale.StartDate, ct).ConfigureAwait(false);
        await CreateMembershipAsync(branch, m.Id, sale.VersionId, startDate, today, current.Id, sale.Discount, ct).ConfigureAwait(false);
        return m.Id;
    }

    /// <summary>Stores the sale when its discount is more than one person may give. Null: go ahead and make it.</summary>
    private async Task<Approval?> WaitsAsync(BranchInfo branch, string memberId, LocalDate startDate, DiscountedSale sale, CancellationToken ct)
    {
        if (sale.Discount is not { } discount)
        {
            return null;
        }

        var plan = await PlanAsync(branch, memberId, sale.VersionId, startDate, discount, ct).ConfigureAwait(false);

        // A plan change makes room for the new membership itself.
        if (plan.Overlaps && sale.Sale != Change)
        {
            throw Overlapping();
        }

        if (!await approvals.OverLimitAsync(Kind, discount.Minor, plan.Currency, ct).ConfigureAwait(false))
        {
            return null;
        }

        var what = sale.Sale switch { Enroll => "New membership", Renew => "Renewal", _ => "Plan change" };
        return await approvals.AskAsync(
                new NewApproval(Kind, branch.Id, $"{what}, {plan.PlanName}", sale, memberId, discount.Reason, discount.Minor, plan.Currency), ct)
            .ConfigureAwait(false);
    }

    /// <summary>The day a renewal starts, asked for or the first possible one. Refuses a membership that cannot be renewed.</summary>
    private async Task<LocalDate> RenewalStartAsync(BranchInfo branch, MembershipRecord previous, LocalDate today, string? asked, CancellationToken ct)
    {
        if (previous.Status is not ("active" or "expired") || previous.CancelEffectiveDate is not null
            || await store.HasLaterAsync(branch.Id, previous.MemberId, previous.StartDate, ct).ConfigureAwait(false))
        {
            throw Problem.Conflict(
                "Only the latest active or expired membership without scheduled cancellation can be renewed.", "renewal-not-allowed");
        }

        var earliest = previous.EndDate >= today ? previous.EndDate.PlusDays(1) : today;
        var startDate = asked is null ? earliest : GymCalendar.ParseDate(asked);
        return startDate < earliest ? throw Problem.Invalid($"Renewal startDate cannot precede {Text(earliest)}.") : startDate;
    }

    private async Task NeedChangeableAsync(BranchInfo branch, MembershipRecord current, string versionId, CancellationToken ct)
    {
        if (current.Status != "active" || current.CancelEffectiveDate is not null)
        {
            throw Problem.Conflict("Only an active membership without a scheduled cancellation can change plan.", "plan-change-not-allowed");
        }

        if (current.PlanVersionId == versionId)
        {
            throw Problem.Invalid("Choose a different plan version.");
        }

        if (await store.HasLaterAsync(branch.Id, current.MemberId, current.StartDate, ct).ConfigureAwait(false))
        {
            throw Problem.Conflict("Cannot change plan while a later membership exists.", "plan-change-not-allowed");
        }
    }

    private async Task<(MembershipSummary Membership, RecordedInvoice Invoice)> SwitchPlanAsync(
        BranchInfo branch, MembershipRecord current, string versionId, LocalDate today, Discount? discount, CancellationToken ct)
    {
        var actor = currentSession.Require();

        // An endless cutoff keeps future bookings for now; the ones the new membership does not cover are cancelled below.
        await cancelMembership.ExecuteAsync(branch.Id, current.Id, today, Instant.MaxValue, actor.UserId, ct).ConfigureAwait(false);
        var (membership, invoice) = await CreateMembershipAsync(branch, current.MemberId, versionId, today, today, null, discount, ct).ConfigureAwait(false);
        await store.CancelUncoveredBookingsAsync(branch.Id, current.MemberId, ct).ConfigureAwait(false);
        var payload = JsonSerializer.Serialize(new Dictionary<string, string>
        {
            ["toMembershipId"] = membership.Id,
            ["fromPlanVersionId"] = current.PlanVersionId,
            ["toPlanVersionId"] = versionId,
        });
        await lifecycle.AppendEventAsync(branch.Id, current.Id, "plan_changed", today, actor.UserId, payload, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
        await audit.WriteAsync(
            "membership.plan_changed",
            "membership",
            current.Id,
            new Dictionary<string, object?> { ["memberId"] = current.MemberId, ["toMembershipId"] = membership.Id, ["invoiceNumber"] = invoice.Number },
            cancellationToken: ct).ConfigureAwait(false);
        return (membership, invoice);
    }

    /// <summary>One membership of the auto-renew run, in its own transaction, starting the day after the current one ends.</summary>
    internal Task<AutoRenewed> RenewAutomaticallyAsync(BranchInfo branch, AutoRenewCandidate candidate, LocalDate today, CancellationToken cancellationToken) =>
        unitOfWork.InTransactionAsync(
            async ct =>
            {
                await reconcile.ExecuteAsync(branch.Id, candidate.MemberId, today, branch.TimeZone, ct).ConfigureAwait(false);
                var current = await store.FindAsync(branch.Id, candidate.Id, forUpdate: true, ct).ConfigureAwait(false);
                if (current is not { Status: "active", CancelEffectiveDate: null })
                {
                    throw Problem.Conflict("Membership is no longer active.", "renewal-not-allowed");
                }

                var (membership, invoice) = await CreateMembershipAsync(
                    branch, candidate.MemberId, candidate.PlanVersionId!, candidate.EndDate.PlusDays(1), today, candidate.Id, null, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "membership.auto_renewed", "membership", candidate.Id, new Dictionary<string, object?> { ["newMembershipId"] = membership.Id }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return new AutoRenewed(candidate.Id, membership.Id, invoice.Number);
            },
            cancellationToken);

    /// <summary><c>createMembership()</c>: overlap check, membership row, invoice, event and audit.</summary>
    private async Task<(MembershipSummary Membership, RecordedInvoice Invoice)> CreateMembershipAsync(
        BranchInfo branch, string memberId, string versionId, LocalDate startDate, LocalDate today, string? previousMembershipId, Discount? discount,
        CancellationToken ct)
    {
        var actor = currentSession.Require();
        var plan = await PlanAsync(branch, memberId, versionId, startDate, discount, ct).ConfigureAwait(false);
        var chargedMinor = plan.PriceMinor - (discount?.Minor ?? 0);

        var endDate = startDate.PlusDays(plan.DurationDays - 1);
        if (plan.Overlaps)
        {
            throw Overlapping();
        }

        var membership = new MembershipSummary(ForgeId.New("ms"), Text(startDate), Text(endDate), startDate > today ? "scheduled" : "active");
        var now = clock.GetCurrentInstant();
        await store.InsertAsync(
            new NewMembership(
                membership.Id, branch.Id, memberId, plan.Id, startDate, endDate, membership.Status, chargedMinor, plan.Currency, previousMembershipId,
                actor.UserId, now),
            ct).ConfigureAwait(false);
        var description = string.Create(
            CultureInfo.InvariantCulture, $"{(previousMembershipId is null ? string.Empty : "Renewal: ")}{plan.PlanName} (v{plan.VersionNo})");
        var invoice = await invoices.RecordAsync(
            branch,
            memberId,
            today,
            today.PlusDays(7),
            [new InvoiceLineInput(description, 1, chargedMinor, plan.Id)],
            membership.Id,
            plan.Currency,
            ct).ConfigureAwait(false);
        var eventType = previousMembershipId is null ? "created" : "renewed";
        if (discount is null)
        {
            await lifecycle.AppendEventAsync(branch.Id, membership.Id, eventType, startDate, actor.UserId, now, ct).ConfigureAwait(false);
        }
        else
        {
            var payload = JsonSerializer.Serialize(
                new Dictionary<string, object> { ["listPriceMinor"] = plan.PriceMinor, ["discountMinor"] = discount.Minor, ["discountReason"] = discount.Reason });
            await lifecycle.AppendEventAsync(branch.Id, membership.Id, eventType, startDate, actor.UserId, payload, now, ct).ConfigureAwait(false);
        }

        var metadata = new Dictionary<string, object?> { ["memberId"] = memberId, ["invoiceNumber"] = invoice.Number };
        if (previousMembershipId is not null)
        {
            metadata["previousMembershipId"] = previousMembershipId;
        }

        if (discount is not null)
        {
            metadata["discountMinor"] = discount.Minor;
            metadata["discountReason"] = discount.Reason;
        }

        await audit.WriteAsync(
            previousMembershipId is null ? "enrollment.created" : "membership.renewed", "membership", membership.Id, metadata, cancellationToken: ct)
            .ConfigureAwait(false);
        return (membership, invoice);
    }

    /// <summary>The plan somebody chose, which must be on sale and cost at least the discount.</summary>
    private async Task<PlanVersionRecord> PlanAsync(
        BranchInfo branch, string memberId, string versionId, LocalDate startDate, Discount? discount, CancellationToken ct)
    {
        var plan = await store.PlanVersionAsync(branch.Id, versionId, memberId, startDate, ct).ConfigureAwait(false)
            ?? throw Problem.Missing("Plan version not found.");
        if (!plan.Active)
        {
            throw Problem.Invalid("Archived plans cannot be selected.");
        }

        return discount is not null && discount.Minor > plan.PriceMinor ? throw Problem.Invalid("discountMinor cannot exceed the plan price.") : plan;
    }

    private static ForgeProblemException Overlapping() => Problem.Conflict("Membership overlaps an existing membership or freeze.", "membership-overlap");

    /// <summary>
    /// <c>discountInput()</c> (WF-22): an optional enrollment or renewal discount. Management only; a reason is required.
    /// </summary>
    private Discount? DiscountInput(JsonElement input)
    {
        var value = Input.Get(input, "discountMinor");
        if (Input.IsNullish(value))
        {
            return null;
        }

        var minor = Input.WholeNumber(value, "discountMinor");
        if (minor == 0)
        {
            return null;
        }

        if (!currentSession.Require().Can(Permissions.MembershipsDiscount))
        {
            throw Problem.Forbidden("Only management can apply a discount.");
        }

        return new Discount(minor, Input.RequiredString(Input.Get(input, "discountReason"), "discountReason", 200));
    }

    private const string Enroll = "enroll";
    private const string Renew = "renew";
    private const string Change = "change";

    private sealed record Discount(long Minor, string Reason);

    /// <summary>What a discount that waits for a second person was for. Done again in full once it is approved.</summary>
    private sealed record DiscountedSale(
        string Sale, string VersionId, Discount? Discount, string? MemberId = null, string? MembershipId = null, string? StartDate = null, string? TrainerId = null);

    /// <summary><c>lockedMembership()</c>: find, reconcile the member up to today, then lock the row.</summary>
    private async Task<MembershipRecord> LockedMembershipAsync(BranchInfo branch, string membershipId, LocalDate today, CancellationToken ct)
    {
        var current = await store.FindAsync(branch.Id, membershipId, forUpdate: false, ct).ConfigureAwait(false)
            ?? throw Problem.Missing("Membership not found.");
        await reconcile.ExecuteAsync(branch.Id, current.MemberId, today, branch.TimeZone, ct).ConfigureAwait(false);
        return await store.FindAsync(branch.Id, current.Id, forUpdate: true, ct).ConfigureAwait(false)
            ?? throw Problem.Missing("Membership not found.");
    }

    private Task SyncAsync(string? memberId, CancellationToken cancellationToken) =>
        memberId is null ? Task.CompletedTask : biometrics.SyncBestEffortAsync(memberId, cancellationToken);

    private LocalDate Today(BranchInfo branch) => GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant()));

    private static int DaysBetween(LocalDate from, LocalDate to) => Period.Between(from, to, PeriodUnits.Days).Days;

    private static string Text(LocalDate day) => LocalDatePattern.Iso.Format(day);
}
