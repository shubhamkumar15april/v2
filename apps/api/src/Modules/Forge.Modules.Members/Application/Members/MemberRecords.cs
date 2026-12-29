using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Members.Application.Members;

/// <summary>
/// The Members module's public contract (<see cref="IMemberRecords"/>): <c>member()</c>, <c>createMemberRecord()</c>
/// and <c>assignTrainer()</c> from members.ts, with the same validation order and messages.
/// </summary>
public sealed partial class MemberRecords(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IMembersStore store,
    IPersonDetailsStore personDetails,
    IAuditWriter audit,
    IRoleAssignments assignments,
    IClock clock) : IMemberRecords
{
    public Task<MemberRecord> FindAsync(string memberId, bool forUpdate, bool active, CancellationToken cancellationToken) =>
        FindAsync(memberId, assigned: false, forUpdate, active, cancellationToken);

    public Task<MemberRecord> FindAssignedAsync(string memberId, bool forUpdate, bool active, CancellationToken cancellationToken) =>
        FindAsync(memberId, assigned: true, forUpdate, active, cancellationToken);

    private async Task<MemberRecord> FindAsync(string memberId, bool assigned, bool forUpdate, bool active, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var ownTrainer = assigned || actor.Role == Roles.Trainer ? actor.TrainerId ?? string.Empty : null;
        var member = await store.FindAsync(actor.BranchId, memberId, ownTrainer, forUpdate, cancellationToken).ConfigureAwait(false);
        if (member is null || (active && member.Status == "anonymized"))
        {
            throw Problem.Missing("Member not found.");
        }

        return member;
    }

    public async Task<CreatedMember> CreateAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var firstName = Input.RequiredString(Input.Get(input, "firstName"), "firstName", 120);
        var lastName = Input.RequiredString(Input.Get(input, "lastName"), "lastName", 120);
        var phone = PhoneInput.Normalize(Input.Get(input, "phone"), branch.DefaultCountryCode)
            ?? throw Problem.Invalid("Mobile number is required.");
        var email = OptionalEmail(Input.Get(input, "email")) ?? throw Problem.Invalid("Email is required.");
        var allowDuplicate = Input.Get(input, "allowDuplicatePhone")?.ValueKind == JsonValueKind.True;
        var reason = Input.Optional(Input.Get(input, "duplicatePhoneReason"), "duplicatePhoneReason", 300);
        if (allowDuplicate && !actor.Can(Permissions.MembersDuplicatePhone))
        {
            throw Problem.Forbidden("Only Owners may override duplicate phone checks.");
        }

        if (allowDuplicate && reason is null)
        {
            throw Problem.Invalid("duplicatePhoneReason is required when allowing a duplicate.");
        }

        await CheckPhoneAsync(branch.Id, phone, allowDuplicate, null, cancellationToken).ConfigureAwait(false);
        var number = await store.NextMemberNumberAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        var code = $"M-{number.ToString("000000", CultureInfo.InvariantCulture)}";
        var notes = Input.Optional(Input.Get(input, "notes"), "notes", 2000);
        var legacy = Input.Optional(Input.Get(input, "legacyReference"), "legacyReference", 120);
        var id = ForgeId.New("mem");
        var now = clock.GetCurrentInstant();
        await store.InsertAsync(
            new NewMember(id, branch.Id, code, firstName, lastName, phone, email, notes, allowDuplicate, reason, legacy, now),
            cancellationToken).ConfigureAwait(false);
        var details = PersonDetails.Read(Input.Get(input, "details"), GymCalendar.GymDay(branch.TimeZone, now), branch.DefaultCountryCode);
        await personDetails.SaveAsync(PersonRecord.Member, id, details, cancellationToken).ConfigureAwait(false);
        await audit.WriteAsync("member.created", "member", id, new Dictionary<string, object?> { ["memberCode"] = code }, cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        return new CreatedMember(id, code, firstName, lastName, phone, email, notes, "active", 1);
    }

    public async Task<MovedMember> MoveToBranchAsync(MemberRecord member, string targetBranchId, LocalDate today, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(member);
        var actor = currentSession.Require();
        var record = await store.ReturningRecordAsync(targetBranchId, member, cancellationToken).ConfigureAwait(false);
        if (record is null)
        {
            var phone = member.Phone ?? throw Problem.Invalid("Mobile number is required.");
            var email = member.Email ?? throw Problem.Invalid("Email is required.");
            await CheckPhoneAsync(targetBranchId, phone, member.AllowDuplicatePhone, null, cancellationToken).ConfigureAwait(false);
            var number = await store.NextMemberNumberAsync(targetBranchId, cancellationToken).ConfigureAwait(false);
            record = new MovedMember(ForgeId.New("mem"), $"M-{number.ToString("000000", CultureInfo.InvariantCulture)}");
            await store.InsertAsync(
                new NewMember(
                    record.Id, targetBranchId, record.MemberCode, member.FirstName, member.LastName, phone, email, member.Notes,
                    member.AllowDuplicatePhone, member.DuplicatePhoneReason, null, clock.GetCurrentInstant()),
                cancellationToken).ConfigureAwait(false);
            await audit.WriteAsync(
                "member.created", "member", record.Id, new Dictionary<string, object?> { ["memberCode"] = record.MemberCode },
                new AuditActor(actor.UserId, actor.Role, targetBranchId), cancellationToken).ConfigureAwait(false);
        }

        if (member.Details is { IsEmpty: false })
        {
            await personDetails.SaveAsync(PersonRecord.Member, record.Id, member.Details, cancellationToken).ConfigureAwait(false);
        }

        if (await store.LeaveBranchAsync(member, record.Id, targetBranchId, today, cancellationToken).ConfigureAwait(false) is { } login)
        {
            await assignments.AssignLikeAccountAsync(
                    actor.Access.OrganizationId ?? IRoleAssignments.MainOrganization, login, Roles.Member, [targetBranchId], actor.UserId, cancellationToken)
                .ConfigureAwait(false);
        }

        return record;
    }

    public async Task<TrainerAssignment> AssignTrainerAsync(string memberId, string trainerId, LocalDate today, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var status = await store.TrainerStatusAsync(actor.BranchId, trainerId, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing("Trainer not found.");
        if (status != "active")
        {
            throw Problem.Invalid("Inactive trainers cannot be assigned.");
        }

        var id = ForgeId.New("ta");
        await store.AssignTrainerAsync(actor.BranchId, memberId, trainerId, id, today, actor.UserId, clock.GetCurrentInstant(), cancellationToken)
            .ConfigureAwait(false);
        await audit.WriteAsync("trainer.assigned", "member", memberId, new Dictionary<string, object?> { ["trainerId"] = trainerId }, cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        return new TrainerAssignment(id, trainerId, LocalDatePattern.Iso.Format(today));
    }

    /// <summary><c>phoneConflict()</c>: 409 <c>duplicate-phone</c> unless overridden, under a per-phone advisory lock.</summary>
    internal async Task CheckPhoneAsync(string branchId, string? phone, bool overridden, string? exceptMemberId, CancellationToken cancellationToken)
    {
        if (phone is null || overridden)
        {
            return;
        }

        await store.LockPhoneAsync(branchId, phone, cancellationToken).ConfigureAwait(false);
        if (await store.PhoneOwnerAsync(branchId, phone, exceptMemberId, cancellationToken).ConfigureAwait(false) is { } code)
        {
            throw Problem.Conflict($"Phone already belongs to member {code}.", "duplicate-phone");
        }
    }

    /// <summary><c>optionalEmail()</c>: blank → null, else lower-cased and shape-checked.</summary>
    internal static string? OptionalEmail(JsonElement? raw)
    {
        if (raw is { ValueKind: JsonValueKind.String } text && Input.JsTrim(JsonStrings.Read(text)).Length == 0)
        {
            return null;
        }

        var value = Input.Optional(raw, "email", 320);
        if (value is null)
        {
            return null;
        }

        var lower = value.ToLowerInvariant();
        return EmailShape().IsMatch(lower) ? lower : throw Problem.Invalid("Enter a valid email address.");
    }

    // /^[^\s@]+@[^\s@]+\.[^\s@]+$/ with JavaScript's \s.
    [GeneratedRegex("^[^\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff@]+@[^\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff@]+\\.[^\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff@]+$")]
    private static partial Regex EmailShape();
}
