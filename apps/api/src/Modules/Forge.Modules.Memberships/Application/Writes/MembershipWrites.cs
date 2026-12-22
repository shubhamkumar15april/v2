using System.Globalization;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Memberships.Application.Lifecycle;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Memberships.Application.Writes;

public sealed record EnrolledMember(string Id, string MemberCode);

public sealed record Enrollment(EnrolledMember Member, MembershipSummary Membership, RecordedInvoice Invoice);

public sealed record Renewal(MembershipSummary Membership, RecordedInvoice Invoice);

public sealed record FreezeCreated(string Id, string Status, string StartDate, string PlannedResumeDate, int RemainingDays);

public sealed record ResumedMembership(string Id, string Status, string EndDate);

public sealed record ResumedFreeze(string Id, string Status, string ResumedOn, string NewEndDate);

public sealed record Resumed(ResumedMembership Membership, ResumedFreeze Freeze);

public sealed record FreezeCancelled(string Id, string Status);

public sealed record MembershipCancelled(string Id, string Status, string EndDate, string? CancelEffectiveDate);

/// <summary>A write result with the member page as its location (members.ts <c>created()</c>).</summary>
public sealed record MembershipWriteResult<T>(string MemberId, T Body);

/// <summary>Port of memberships.ts: enroll, renew, freeze, resume, cancel a scheduled freeze, cancel.</summary>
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
    IClock clock)
{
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

                var (membership, invoice) = await CreateMembershipAsync(branch, id, versionId, startDate, today, null, discount, ct).ConfigureAwait(false);
                if (trainerId is not null)
                {
                    await members.AssignTrainerAsync(id, trainerId, today, ct).ConfigureAwait(false);
                }

                affected = id;
                return new IdempotentResponse(201, new Enrollment(new EnrolledMember(id, code), membership, invoice), $"/members/{id}");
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

                if (previous.Status is not ("active" or "expired") || previous.CancelEffectiveDate is not null
                    || await store.HasLaterAsync(branch.Id, m.Id, previous.StartDate, ct).ConfigureAwait(false))
                {
                    throw Problem.Conflict(
                        "Only the latest active or expired membership without scheduled cancellation can be renewed.", "renewal-not-allowed");
                }

                var earliest = previous.EndDate >= today ? previous.EndDate.PlusDays(1) : today;
                var startDate = Input.IsTruthy(Input.Get(input, "startDate"))
                    ? GymCalendar.ParseDate(Input.Day(Input.Get(input, "startDate"), "startDate"))
                    : earliest;
                if (startDate < earliest)
                {
                    throw Problem.Invalid($"Renewal startDate cannot precede {Text(earliest)}.");
                }

                var (membership, invoice) = await CreateMembershipAsync(branch, m.Id, versionId, startDate, today, previous.Id, discount, ct).ConfigureAwait(false);
                renewed = m.Id;
                return new IdempotentResponse(201, new Renewal(membership, invoice), $"/members/{m.Id}");
            },
            cancellationToken).ConfigureAwait(false);
        await SyncAsync(renewed, cancellationToken).ConfigureAwait(false);
        return response;
    }

    public async Task<MembershipWriteResult<FreezeCreated>> FreezeAsync(string membershipId, JsonElement input, CancellationToken cancellationToken)
    {
        Input.RequireObject(input);
        var startDate = GymCalendar.ParseDate(Input.Day(Input.Get(input, "startDate"), "startDate"));
        var plannedResumeDate = GymCalendar.ParseDate(Input.Day(Input.Get(input, "plannedResumeDate"), "plannedResumeDate"));
        var reason = Input.RequiredString(Input.Get(input, "reason"), "reason", 300);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var actor = currentSession.Require();
        var today = Today(branch);
        var (result, immediate) = await unitOfWork.InTransactionAsync(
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
                var data = new FreezeCreated(
                    ForgeId.New("frz"),
                    immediate ? "active" : "scheduled",
                    Text(startDate),
                    Text(plannedResumeDate),
                    immediate ? DaysBetween(startDate, m.EndDate) + 1 : 0);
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
                return (new MembershipWriteResult<FreezeCreated>(m.MemberId, data), immediate);
            },
            cancellationToken).ConfigureAwait(false);
        if (immediate)
        {
            await SyncAsync(result.MemberId, cancellationToken).ConfigureAwait(false);
        }

        return result;
    }

    public async Task<Resumed> ResumeAsync(string membershipId, CancellationToken cancellationToken)
    {
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var actor = currentSession.Require();
        var today = Today(branch);
        var (memberId, body) = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var m = await LockedMembershipAsync(branch, membershipId, today, ct).ConfigureAwait(false);
                var freeze = await store.ActiveFreezeAsync(branch.Id, m.Id, ct).ConfigureAwait(false);
                if (m.Status != "frozen" || freeze is null)
                {
                    throw Problem.Conflict("Membership does not have an active freeze to resume.");
                }

                var endDate = today.PlusDays(freeze.RemainingDays - 1);
                await store.ResumeAsync(m.Id, freeze.Id, today, endDate, ct).ConfigureAwait(false);
                var payload = JsonSerializer.Serialize(new Dictionary<string, string> { ["oldEndDate"] = Text(m.EndDate), ["newEndDate"] = Text(endDate) });
                await lifecycle.AppendEventAsync(branch.Id, m.Id, "resumed", today, actor.UserId, payload, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                await audit.WriteAsync("membership.resumed", "membership", m.Id, cancellationToken: ct).ConfigureAwait(false);
                return (m.MemberId, new Resumed(
                    new ResumedMembership(m.Id, "active", Text(endDate)),
                    new ResumedFreeze(freeze.Id, "resumed", Text(today), Text(endDate))));
            },
            cancellationToken).ConfigureAwait(false);
        await SyncAsync(memberId, cancellationToken).ConfigureAwait(false);
        return body;
    }

    public async Task<FreezeCancelled> CancelFreezeAsync(string membershipId, string freezeId, CancellationToken cancellationToken)
    {
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var actor = currentSession.Require();
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var m = await LockedMembershipAsync(branch, membershipId, Today(branch), ct).ConfigureAwait(false);
                var freeze = await store.FreezeAsync(branch.Id, m.Id, freezeId, ct).ConfigureAwait(false) ?? throw Problem.Missing("Freeze not found.");
                if (freeze.Status != "scheduled")
                {
                    throw Problem.Conflict("Only scheduled freezes can be cancelled.");
                }

                await store.CancelFreezeAsync(freeze.Id, ct).ConfigureAwait(false);
                await lifecycle.AppendEventAsync(branch.Id, m.Id, "freeze_cancelled", freeze.StartDate, actor.UserId, clock.GetCurrentInstant(), ct)
                    .ConfigureAwait(false);
                await audit.WriteAsync("freeze.cancelled", "freeze", freeze.Id, cancellationToken: ct).ConfigureAwait(false);
                return new FreezeCancelled(freeze.Id, "cancelled");
            },
            cancellationToken).ConfigureAwait(false);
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

                await audit.WriteAsync("membership.cancel", "membership", m.Id, cancellationToken: ct).ConfigureAwait(false);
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

    /// <summary><c>createMembership()</c>: overlap check, membership row, invoice, event and audit.</summary>
    private async Task<(MembershipSummary Membership, RecordedInvoice Invoice)> CreateMembershipAsync(
        BranchInfo branch, string memberId, string versionId, LocalDate startDate, LocalDate today, string? previousMembershipId, Discount? discount,
        CancellationToken ct)
    {
        var actor = currentSession.Require();
        var plan = await store.PlanVersionAsync(branch.Id, versionId, ct).ConfigureAwait(false) ?? throw Problem.Missing("Plan version not found.");
        if (!plan.Active)
        {
            throw Problem.Invalid("Archived plans cannot be selected.");
        }

        if (discount is not null && discount.Minor > plan.PriceMinor)
        {
            throw Problem.Invalid("discountMinor cannot exceed the plan price.");
        }

        var chargedMinor = plan.PriceMinor - (discount?.Minor ?? 0);

        var endDate = startDate.PlusDays(plan.DurationDays - 1);
        if (await store.OverlapsAsync(branch.Id, memberId, startDate, endDate, ct).ConfigureAwait(false))
        {
            throw Problem.Conflict("Membership overlaps an existing membership or freeze.", "membership-overlap");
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

        if (currentSession.Require().Role is not ("owner" or "manager"))
        {
            throw Problem.Forbidden("Only management can apply a discount.");
        }

        return new Discount(minor, Input.RequiredString(Input.Get(input, "discountReason"), "discountReason", 200));
    }

    private sealed record Discount(long Minor, string Reason);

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
