using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Members.Application.Members;

public sealed record MemberUpdated(
    string Id, string MemberCode, string FirstName, string LastName, string? Phone, string? Email, string? Notes, string Status,
    bool AllowDuplicatePhone, string? DuplicatePhoneReason, int Version);

public sealed record MemberAnonymized(string Id, string Status, string MemberCode);

public sealed record MemberDeleted(string Id, string MemberCode, bool Deleted);

public sealed record MemberDeleteCheck(
    string Id, string MemberCode, string Status, int Version, bool HasLegalHold, int ActiveMembershipCount, int MembershipCount,
    int NonVoidInvoiceCount, int InvoiceCount, long OutstandingMinor, int PaymentCount, int RefundCount, int AttendanceCount,
    int BiometricMappingCount, bool HasLinkedPortalAccount, bool OwnerMfaEnabled, IReadOnlyList<string> Blockers,
    bool EligibleForHardDelete, bool EligibleForAnonymize);

public sealed record ExportedMember(string Id, string MemberCode, string FirstName, string LastName, string? Phone, string? Email, string Status);

public sealed record ExportedInvoice(string Id, string Number, string Status, long TotalMinor, string Currency);

public sealed record MemberExport(
    string ExportedAt, ExportedMember Member, IReadOnlyList<MembershipRow> Memberships, IReadOnlyList<ExportedInvoice> Invoices,
    IReadOnlyList<AttendanceExportRow> Attendance);

/// <summary>Either the JSON export or the CSV download of GET /members/{id}/export.</summary>
public sealed record MemberExportResult(MemberExport? Json, string? CsvFilename, IReadOnlyList<IReadOnlyList<object?>>? CsvRows);

/// <summary>POST /members, PATCH /members/{id} and POST /members/{id}/trainer.</summary>
public sealed class MemberEditing(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    MemberRecords records,
    IMembersStore store,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IMemberBiometricSync biometrics,
    IIdempotencyService idempotency,
    IClock clock)
{
    /// <summary>
    /// POST /members. With an <c>Idempotency-Key</c> a retried submit replays the first response (F-20);
    /// without one it creates the member as before.
    /// </summary>
    public async Task<IdempotentResponse> CreateAsync(JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        if (idempotencyKey is null)
        {
            var member = await unitOfWork.InTransactionAsync(ct => records.CreateAsync(input, ct), cancellationToken).ConfigureAwait(false);
            return Created(member);
        }

        return await idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            input,
            async ct => Created(await records.CreateAsync(input, ct).ConfigureAwait(false)),
            cancellationToken).ConfigureAwait(false);
    }

    private static IdempotentResponse Created(CreatedMember member) => new(201, member, $"/members/{member.Id}");

    public async Task<MemberUpdated> UpdateAsync(string memberId, QueryValues query, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        Input.RequireObject(input);
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var (body, nameChanged) = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var m = await records.FindAsync(memberId, forUpdate: true, active: true, ct).ConfigureAwait(false);
                EntityVersion.Match(ifMatch, m.Version);
                var firstName = Input.Get(input, "firstName") is { } f ? Input.RequiredString(f, "firstName", 120) : m.FirstName;
                var lastName = Input.Get(input, "lastName") is { } l ? Input.RequiredString(l, "lastName", 120) : m.LastName;
                var phone = Input.Get(input, "phone") is { } p
                    ? PhoneInput.Normalize(p, branch.DefaultCountryCode) ?? throw Problem.Invalid("Mobile number is required.")
                    : m.Phone;
                var email = Input.Get(input, "email") is { } e
                    ? MemberRecords.OptionalEmail(e) ?? throw Problem.Invalid("Email is required.")
                    : m.Email;
                var notes = Input.Get(input, "notes") is { } n ? Input.Optional(n, "notes", 2000) : m.Notes;
                var rawOverride = Input.Get(input, "allowDuplicatePhone");
                var overridden = rawOverride is null ? m.AllowDuplicatePhone : rawOverride.Value.ValueKind == JsonValueKind.True;
                var reason = !overridden
                    ? null
                    : Input.Get(input, "duplicatePhoneReason") is { } r ? Input.Optional(r, "duplicatePhoneReason", 300) : m.DuplicatePhoneReason;
                if (rawOverride?.ValueKind == JsonValueKind.True && actor.Role != Roles.Owner)
                {
                    throw Problem.Forbidden("Only Owners may override duplicate phone checks.");
                }

                if (overridden && string.IsNullOrEmpty(reason))
                {
                    throw Problem.Invalid("duplicatePhoneReason is required when allowing a duplicate.");
                }

                if (phone != m.Phone || overridden != m.AllowDuplicatePhone)
                {
                    await records.CheckPhoneAsync(branch.Id, phone, overridden, m.Id, ct).ConfigureAwait(false);
                }

                await store.UpdateAsync(m.Id, new MemberChanges(firstName, lastName, phone, email, notes, overridden, reason), ct).ConfigureAwait(false);
                await audit.WriteAsync("member.updated", "member", m.Id, cancellationToken: ct).ConfigureAwait(false);
                return (
                    new MemberUpdated(m.Id, m.MemberCode, firstName, lastName, phone, email, notes, m.Status, overridden, reason, m.Version + 1),
                    firstName != m.FirstName || lastName != m.LastName);
            },
            cancellationToken).ConfigureAwait(false);
        if (nameChanged)
        {
            await biometrics.SyncBestEffortAsync(body.Id, cancellationToken).ConfigureAwait(false);
        }

        return body;
    }

    public async Task<(string MemberId, TrainerAssignment Assignment)> AssignTrainerAsync(string memberId, JsonElement input, CancellationToken cancellationToken)
    {
        var trainerId = Input.Get(input, "trainerId");
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var m = await records.FindAsync(memberId, forUpdate: true, active: true, ct).ConfigureAwait(false);
                var trainer = Input.RequiredString(trainerId, "trainerId", 64);
                var branch = await branches.CurrentAsync(ct).ConfigureAwait(false);
                var today = GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant()));
                return (m.Id, await records.AssignTrainerAsync(m.Id, trainer, today, ct).ConfigureAwait(false));
            },
            cancellationToken).ConfigureAwait(false);
    }
}

/// <summary>The owner-only privacy operations: export, anonymize, delete-check and delete.</summary>
public sealed class MemberPrivacy(
    ICurrentSession currentSession,
    MemberRecords records,
    IMembersStore store,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IOwnerStepUp stepUp,
    IRequestThrottle throttle,
    IAuthIdentityEraser identities,
    IMemberBiometricSync biometrics,
    IClock clock)
{
    private static readonly string[] Formats = ["json", "csv"];

    public async Task<MemberExportResult> ExportAsync(string memberId, QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("format");
        var m = await records.FindAsync(memberId, forUpdate: false, active: false, cancellationToken).ConfigureAwait(false);
        var format = Input.Choice(JsonSerializer.SerializeToElement((query.Get("format") ?? "json").ToLowerInvariant()), "format", Formats);
        await throttle.HitAsync("member-export", currentSession.Require().UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var memberships = await store.MembershipsAsync(m.BranchId, m.Id, cancellationToken).ConfigureAwait(false);
        var invoices = await store.InvoicesAsync(m.BranchId, m.Id, cancellationToken).ConfigureAwait(false);
        var attendance = await store.AttendanceAsync(m.BranchId, m.Id, cancellationToken).ConfigureAwait(false);
        await audit.WriteAsync(
            "member.exported",
            "member",
            m.Id,
            new Dictionary<string, object?> { ["format"] = format, ["rowCount"] = memberships.Count + invoices.Count + attendance.Count },
            cancellationToken: cancellationToken).ConfigureAwait(false);
        if (format == "csv")
        {
            var rows = new List<IReadOnlyList<object?>>
            {
                new object?[] { "Category", "Id", "Detail", "Date" },
                new object?[] { "Member", m.MemberCode, $"{m.FirstName} {m.LastName}", JsTimestamp.Format(m.CreatedAt) },
            };
            rows.AddRange(memberships.Select(s => (IReadOnlyList<object?>)new object?[] { "Membership", s.Id, s.Status, $"{s.StartDate}..{s.EndDate}" }));
            rows.AddRange(invoices.Select(i => (IReadOnlyList<object?>)new object?[] { "Invoice", i.Number, $"{i.TotalMinor} {i.Currency} ({i.Status})", i.IssueDate }));
            rows.AddRange(attendance.Select(a => (IReadOnlyList<object?>)new object?[] { "Attendance", a.Id, a.Source, a.GymDay }));
            return new MemberExportResult(null, $"member-{m.MemberCode}.csv", rows);
        }

        return new MemberExportResult(
            new MemberExport(
                JsTimestamp.Format(clock.GetCurrentInstant()),
                new ExportedMember(m.Id, m.MemberCode, m.FirstName, m.LastName, m.Phone, m.Email, m.Status),
                memberships,
                invoices.Select(i => new ExportedInvoice(i.Id, i.Number, i.Status, i.TotalMinor, i.Currency)).ToList(),
                attendance),
            null,
            null);
    }

    public async Task<MemberAnonymized> AnonymizeAsync(string memberId, JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        Input.RequiredString(Input.Get(input, "reason"), "reason", 500);
        await stepUp.VerifyAsync(input, "member.anonymize", cancellationToken).ConfigureAwait(false);
        var m = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var m = await records.FindAsync(memberId, forUpdate: true, active: false, ct).ConfigureAwait(false);
                if (m.Status == "anonymized")
                {
                    return await store.HasPendingErasureAsync(m.Id, ct).ConfigureAwait(false)
                        ? m
                        : throw Problem.Conflict("Member is already anonymized.");
                }

                if (await store.HasActiveLegalHoldAsync(actor.BranchId, m.Id, ct).ConfigureAwait(false))
                {
                    throw Problem.Conflict("Cannot anonymize a member with an active legal hold.", "legal-hold-active");
                }

                await store.AnonymizeAsync(actor.BranchId, m.Id, actor.UserId, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                await audit.WriteAsync("member.anonymized", "member", m.Id, new Dictionary<string, object?> { ["memberId"] = m.Id }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return m;
            },
            cancellationToken).ConfigureAwait(false);
        await EraseIdentitiesAsync(m.Id, "The Forge record was anonymized. Retry to finish removing the Supabase identity.", cancellationToken)
            .ConfigureAwait(false);
        await biometrics.SyncBestEffortAsync(m.Id, cancellationToken).ConfigureAwait(false);
        return new MemberAnonymized(m.Id, "anonymized", m.MemberCode);
    }

    public async Task<MemberDeleteCheck> DeleteCheckAsync(string memberId, QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var actor = currentSession.Require();
        var m = await records.FindAsync(memberId, forUpdate: false, active: false, cancellationToken).ConfigureAwait(false);
        var counts = await store.DeleteCountsAsync(actor.BranchId, m.Id, actor.UserId, cancellationToken).ConfigureAwait(false);
        var blockers = Blockers(counts);
        return new MemberDeleteCheck(
            m.Id, m.MemberCode, m.Status, m.Version, counts.HasLegalHold, counts.ActiveMembershipCount, counts.MembershipCount,
            counts.NonVoidInvoiceCount, counts.InvoiceCount, counts.OutstandingMinor, counts.PaymentCount, counts.RefundCount,
            counts.AttendanceCount, counts.BiometricMappingCount, counts.HasLinkedPortalAccount, counts.OwnerMfaEnabled, blockers,
            blockers.Count == 0, m.Status != "anonymized" && !counts.HasLegalHold);
    }

    public async Task<MemberDeleted> DeleteAsync(string memberId, QueryValues query, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var actor = currentSession.Require();
        var reason = Input.RequiredString(Input.Get(input, "reason"), "reason", 500);
        if (reason.Length < 10)
        {
            throw Problem.Invalid("Deletion reason must be at least 10 characters.");
        }

        var confirmation = Input.RequiredString(Input.Get(input, "confirmationText"), "confirmationText", 80);
        if (string.IsNullOrEmpty(ifMatch?.Trim()))
        {
            throw new ForgeProblemException(428, ProblemCodes.PreconditionRequired, "If-Match header is required.");
        }

        await stepUp.VerifyAsync(input, "member.delete", cancellationToken).ConfigureAwait(false);
        var (m, devices) = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var m = await records.FindAsync(memberId, forUpdate: true, active: false, ct).ConfigureAwait(false);
                EntityVersion.Match(ifMatch, m.Version);
                if (confirmation != $"DELETE {m.MemberCode}")
                {
                    throw Problem.Invalid($"Confirmation text must match DELETE {m.MemberCode}.");
                }

                var counts = await store.DeleteCountsAsync(actor.BranchId, m.Id, actor.UserId, ct).ConfigureAwait(false);
                if (counts.HasLegalHold)
                {
                    throw Problem.Conflict("Cannot delete a member with an active legal hold.", "legal-hold-active");
                }

                if (Blockers(counts).Count > 0)
                {
                    throw Problem.Conflict(
                        "Member has financial, membership, or attendance ledger history and cannot be permanently deleted. Use Anonymize Member PII instead.",
                        "member-has-ledger-history");
                }

                var devices = await store.BiometricUsersAsync(actor.BranchId, m.Id, ct).ConfigureAwait(false);
                await store.DeleteAsync(actor.BranchId, m.Id, actor.UserId, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "member.deleted",
                    "member",
                    m.Id,
                    new Dictionary<string, object?> { ["memberCode"] = m.MemberCode, ["reason"] = reason },
                    cancellationToken: ct).ConfigureAwait(false);
                await store.RemoveMemberAsync(actor.BranchId, m.Id, ct).ConfigureAwait(false);
                return (m, devices);
            },
            cancellationToken).ConfigureAwait(false);
        await EraseIdentitiesAsync(m.Id, "The member was deleted. Retry cleanup or remove the Supabase portal identity.", cancellationToken)
            .ConfigureAwait(false);
        await biometrics.DeleteBestEffortAsync(devices, cancellationToken).ConfigureAwait(false);
        return new MemberDeleted(m.Id, m.MemberCode, true);
    }

    private async Task EraseIdentitiesAsync(string memberId, string unavailableDetail, CancellationToken cancellationToken)
    {
        foreach (var authUserId in await store.ErasureTasksAsync(memberId, cancellationToken).ConfigureAwait(false))
        {
            if (!await identities.DeleteUserAsync(authUserId, cancellationToken).ConfigureAwait(false))
            {
                throw new ForgeProblemException(503, "auth-unavailable", unavailableDetail);
            }

            await store.CompleteErasureTaskAsync(authUserId, memberId, cancellationToken).ConfigureAwait(false);
        }
    }

    private static List<string> Blockers(DeleteCounts counts)
    {
        var blockers = new List<string>();
        if (counts.HasLegalHold)
        {
            blockers.Add("Active legal hold on member record.");
        }

        if (counts.MembershipCount > 0)
        {
            blockers.Add(counts.ActiveMembershipCount > 0
                ? $"Member has {counts.ActiveMembershipCount} active/scheduled/frozen membership(s)."
                : $"Member has {counts.MembershipCount} recorded membership(s) with immutable lifecycle events.");
        }

        if (counts.InvoiceCount > 0)
        {
            blockers.Add($"Member has {counts.InvoiceCount} invoice record(s) on ledger.");
        }

        if (counts.PaymentCount > 0 || counts.RefundCount > 0)
        {
            blockers.Add($"Member has {counts.PaymentCount} payment(s) and {counts.RefundCount} refund(s).");
        }

        if (counts.AttendanceCount > 0)
        {
            blockers.Add($"Member has {counts.AttendanceCount} attendance check-in(s).");
        }

        return blockers;
    }
}
