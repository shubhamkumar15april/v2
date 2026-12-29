using System.Text.Json;
using Forge.Application.Common;
using NodaTime;

namespace Forge.Application.Abstractions;

/// <summary>A member row as <c>member()</c> in members.ts returns it. Details are null while their column is not there yet.</summary>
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
    string? DuplicatePhoneReason,
    PersonDetails? Details);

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

/// <summary>The member's record in the branch they moved to.</summary>
public sealed record MovedMember(string Id, string MemberCode);

/// <summary>A new trainer assignment.</summary>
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

    /// <summary>The same, and only one of the signed-in trainer's own members.</summary>
    Task<MemberRecord> FindAssignedAsync(string memberId, bool forUpdate, bool active, CancellationToken cancellationToken);

    /// <summary><c>createMemberRecord()</c>: validates the body, checks duplicate phones, allocates the code and audits.</summary>
    Task<CreatedMember> CreateAsync(JsonElement input, CancellationToken cancellationToken);

    /// <summary>
    /// The member half of a branch transfer (WF-15): a record in the target branch (their old one there when they come back),
    /// the portal login moved to it and signed out, the trainer released, and <paramref name="member"/> marked as left.
    /// </summary>
    Task<MovedMember> MoveToBranchAsync(MemberRecord member, string targetBranchId, LocalDate today, CancellationToken cancellationToken);

    /// <summary><c>assignTrainer()</c>: closes the open assignment and opens one from <paramref name="today"/>.</summary>
    Task<TrainerAssignment> AssignTrainerAsync(string memberId, string trainerId, LocalDate today, CancellationToken cancellationToken);
}
