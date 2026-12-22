using System.Text.Json;
using NodaTime;

namespace Forge.Application.Abstractions;

/// <summary>A member row as <c>member()</c> in members.ts returns it.</summary>
public sealed record MemberRecord(
    string Id,
    string BranchId,
    string MemberCode,
    string FirstName,
    string LastName,
    string? Phone,
    string? Email,
    string? Notes,
    string Status,
    int Version,
    Instant CreatedAt,
    bool AllowDuplicatePhone,
    string? DuplicatePhoneReason);

/// <summary>A member created by <see cref="IMemberRecords.CreateAsync"/> (the 201 body of POST /members).</summary>
public sealed record CreatedMember(
    string Id,
    string MemberCode,
    string FirstName,
    string LastName,
    string? Phone,
    string? Email,
    string? Notes,
    string Status,
    int Version);

/// <summary>A trainer assignment (the 201 body of POST /members/{id}/trainer).</summary>
public sealed record TrainerAssignment(string Id, string TrainerId, string AssignedFrom);

/// <summary>
/// Public contract of the Members module for other modules (enrollment, billing, check-ins, portal), which may not
/// reference Members directly. Every lookup is scoped to the session's branch, and trainers only see members
/// currently assigned to them.
/// </summary>
public interface IMemberRecords
{
    /// <summary>
    /// <c>member(context, id, { lock, active })</c>: 404 "Member not found." when absent, outside the trainer's
    /// assignments, or (with <paramref name="active"/>) anonymized. <paramref name="forUpdate"/> locks the row.
    /// </summary>
    Task<MemberRecord> FindAsync(string memberId, bool forUpdate, bool active, CancellationToken cancellationToken);

    /// <summary><c>createMemberRecord()</c>: validates the body, checks duplicate phones, allocates the code and audits.</summary>
    Task<CreatedMember> CreateAsync(JsonElement input, CancellationToken cancellationToken);

    /// <summary><c>assignTrainer()</c>: closes the open assignment and opens one from <paramref name="today"/>.</summary>
    Task<TrainerAssignment> AssignTrainerAsync(string memberId, string trainerId, LocalDate today, CancellationToken cancellationToken);
}
