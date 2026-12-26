using NodaTime;

namespace Forge.Modules.Operations.Application.Complaints;

/// <summary>A complaint as every complaint operation returns it.</summary>
public sealed record Complaint(
    string Id,
    string? MemberId,
    string? MemberName,
    string? MemberCode,
    string Category,
    string Priority,
    string Subject,
    string Details,
    string Status,
    string? AssigneeUserId,
    string? AssigneeName,
    string? Resolution,
    string CreatedBy,
    string CreatedAt,
    string UpdatedAt,
    string? ResolvedAt,
    int Version);

/// <summary><c>GET /complaints</c>.</summary>
public sealed record ComplaintPage(IReadOnlyList<Complaint> Items, string? NextCursor);

/// <summary>Keyset of the complaint list: open, in progress, the rest; newest first within each, then id.</summary>
public sealed record ComplaintCursor(int Rank, string CreatedAt, string Id);

public sealed record NewComplaint(
    string Id, string BranchId, string? MemberId, string Category, string Priority, string Subject, string Details, string? AssigneeUserId,
    string CreatedBy, Instant CreatedAt);

/// <summary>The editable part of a complaint, row-locked for an update.</summary>
public sealed record ComplaintState(
    string Id, string Status, string Priority, string? AssigneeUserId, string? Resolution, Instant? ResolvedAt, int Version);

/// <summary>Complaint rows (complaints.ts SQL).</summary>
public interface IComplaintStore
{
    /// <summary>Open complaints first, then those in progress, then the rest; newest first within each.</summary>
    Task<IReadOnlyList<Complaint>> ListAsync(string branchId, string? status, ComplaintCursor? after, int take, CancellationToken cancellationToken);

    Task<Complaint> GetAsync(string complaintId, CancellationToken cancellationToken);

    Task<bool> IsActiveStaffAsync(string branchId, string userId, CancellationToken cancellationToken);

    Task InsertAsync(NewComplaint complaint, CancellationToken cancellationToken);

    Task<ComplaintState?> LockAsync(string branchId, string complaintId, CancellationToken cancellationToken);

    /// <summary>Stores the state and raises the version by one.</summary>
    Task UpdateAsync(ComplaintState complaint, CancellationToken cancellationToken);
}
