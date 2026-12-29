using System.Text.Json.Serialization;

namespace Forge.Modules.Identity.Application;

public sealed record OrganizationBranch(string Id, string Name, [property: JsonIgnore] string Currency);

/// <summary>More than this, in one go or by one person within 24 hours, needs a second person.</summary>
public sealed record ActionLimit(string Kind, string Currency, long AboveMinor);

/// <summary>A role the signed-in person may give, and where.</summary>
public sealed record AssignableRole(string Role, string RoleName, bool Everywhere, IReadOnlyList<string> BranchIds);

/// <summary><c>GET /organization</c>.</summary>
public sealed record OrganizationView(
    string Id, string Name, int Version, bool CanRename, bool RolesReady, bool EmailCodes, IReadOnlyList<OrganizationBranch> Branches,
    IReadOnlyList<AssignableRole> Assignable, bool RequireTwoStep, bool ApproveNewOwners,
    IReadOnlyList<ActionLimit> Limits, IReadOnlyList<string> Currencies, int WithoutTwoStep);

/// <summary><c>PATCH /organization</c>.</summary>
public sealed record OrganizationChanged(
    string Id, string Name, bool RequireTwoStep, bool ApproveNewOwners, IReadOnlyList<ActionLimit> Limits, int Version);

/// <summary>The organization with its safety rules. A kind that is not in <paramref name="Limits"/> has no limit.</summary>
public sealed record OrganizationRow(string Id, string Name, int Version, bool RequireTwoStep, bool ApproveNewOwners, IReadOnlyList<ActionLimit> Limits);

/// <summary>A role assignment as the database has it.</summary>
public sealed record AssignmentRow(
    string Id, string UserId, string DisplayName, string Email, string Status, string Role, string? BranchId, string? BranchName,
    IReadOnlyDictionary<string, bool> Permissions, int Version, string CreatedAt, string? CreatedByName, bool TwoStep, string? LastLoginAt,
    string? ExpiresAt, string? ReviewedAt);

/// <summary>A role assignment, with what the signed-in person may do about it.</summary>
public sealed record AssignmentView(
    string Id, string UserId, string DisplayName, string Email, string Status, string Role, string RoleName, string? BranchId, string? BranchName,
    IReadOnlyDictionary<string, bool> Permissions, int Version, string CreatedAt, string? CreatedByName, bool TwoStep, string? LastLoginAt,
    string? ExpiresAt, string? ReviewedAt, bool Own, bool CanEnd, bool CanChangePermissions);

/// <summary>Somebody's last day in a role, in the time zone of the branch it is given from.</summary>
public sealed record LastDay(string Day, string TimeZone);

/// <summary>A role whose last day is over.</summary>
public sealed record ExpiredRole(string UserId, string Role, string? BranchId, string OrganizationId);

/// <summary><c>GET /role-assignments</c>.</summary>
public sealed record AssignmentPage(IReadOnlyList<AssignmentView> Items, string? NextCursor);

/// <summary>Where a list newest first goes on.</summary>
public sealed record AccessCursor(string CreatedAt, string Id);

/// <summary><c>POST /role-assignments/{id}/revoke</c> and <c>/invitations/{id}/revoke</c>.</summary>
public sealed record AccessRevoked(bool Revoked);

public sealed record InvitationRow(
    string Id, string Email, string DisplayName, string Role, string? BranchId, string? BranchName, string Status, string CreatedAt, string ExpiresAt,
    string? CreatedByName);

public sealed record InvitationView(
    string Id, string Email, string DisplayName, string Role, string RoleName, string? BranchId, string? BranchName, string Status, string CreatedAt,
    string ExpiresAt, string? CreatedByName, bool CanRevoke);

/// <summary><c>GET /invitations</c>.</summary>
public sealed record InvitationPage(IReadOnlyList<InvitationView> Items, string? NextCursor);

/// <summary><c>POST /invitations</c>: the token leaves the server this once; the database keeps only its hash.</summary>
public sealed record InvitationCreated(InvitationView Invitation, string Token, bool Emailed);

/// <summary><c>POST /auth/invitations/lookup</c>.</summary>
public sealed record InvitationLookup(
    string OrganizationName, string? BranchName, string Role, string RoleName, string Email, string DisplayName, string ExpiresAt, bool HasAccount,
    bool EmailCodes);

/// <summary><c>POST /auth/invitations/accept</c>.</summary>
public sealed record InvitationAccepted(bool Accepted, string Email);

public sealed record NewInvitation(string Id, string OrganizationId, string? BranchId, string Role, string Email, string DisplayName, string TokenHash, string CreatedBy);

/// <summary>An invitation found by its token. <paramref name="InviterRole"/> is null when its sender has left.</summary>
public sealed record OpenInvitation(
    string Id, string OrganizationId, string OrganizationName, string? BranchId, string? BranchName, string Role, string Email, string DisplayName,
    string CreatedBy, string ExpiresAt, string? UserId, string? InviterRole);

/// <summary>SQL of features/organization.ts and features/invitations.ts.</summary>
public interface IAccessStore
{
    Task LockAsync(string key, CancellationToken ct);

    Task<OrganizationRow?> OrganizationAsync(string organizationId, bool forUpdate, CancellationToken ct);

    /// <summary>How many active people in these roles have no two-step sign-in.</summary>
    Task<int> WithoutTwoStepAsync(string organizationId, IReadOnlyCollection<string> roles, CancellationToken ct);

    Task<IReadOnlyList<OrganizationBranch>> BranchesAsync(string organizationId, CancellationToken ct);

    Task ChangeOrganizationAsync(OrganizationRow changed, CancellationToken ct);

    /// <summary>Replaces every limit.</summary>
    Task ChangeLimitsAsync(string organizationId, IReadOnlyList<ActionLimit> limits, CancellationToken ct);

    /// <summary>How many people could approve a new Owner: Heads, and Owners of the whole organization.</summary>
    Task<int> OwnerApproversAsync(string organizationId, CancellationToken ct);

    /// <summary>The account role of somebody who is active; null when they have left.</summary>
    Task<string?> ActiveRoleAsync(string userId, CancellationToken ct);

    Task<IReadOnlyList<AssignmentRow>> AssignmentsAsync(
        string organizationId, IReadOnlyList<string> branchIds, string? pattern, string? role, string? branchId, int? notReviewedForDays, AccessCursor? after, int take,
        CancellationToken ct);

    /// <summary>The role ends when its last day does; null keeps it until somebody ends it.</summary>
    Task LimitAssignmentAsync(string assignmentId, LastDay? until, CancellationToken ct);

    Task MarkReviewedAsync(string assignmentId, string by, CancellationToken ct);

    /// <summary>Up to 50 roles whose last day is over and that nobody ended yet.</summary>
    Task<IReadOnlyList<string>> ExpiredAssignmentsAsync(CancellationToken ct);

    Task<ExpiredRole?> LockExpiredAsync(string assignmentId, CancellationToken ct);

    Task<AssignmentRow?> AssignmentAsync(string organizationId, string id, bool forUpdate, CancellationToken ct);

    /// <summary>Whether somebody already has this role there, or in the whole organization.</summary>
    Task<bool> HoldsRoleAsync(string organizationId, string userId, string role, string? branchId, CancellationToken ct);

    /// <summary>Locks an active person of the organization; false when there is none.</summary>
    Task<bool> LockPersonAsync(string organizationId, string userId, CancellationToken ct);

    Task ChangePermissionsAsync(string assignmentId, IReadOnlyDictionary<string, bool?> changes, CancellationToken ct);

    /// <summary>Ends the membership of somebody without a role left, and the sessions of somebody without a branch.</summary>
    Task CloseAccessAsync(string organizationId, string userId, CancellationToken ct);

    Task<IReadOnlyList<InvitationRow>> InvitationsAsync(
        string organizationId, IReadOnlyList<string> branchIds, bool openOnly, AccessCursor? after, int take, CancellationToken ct);

    Task<InvitationRow?> InvitationAsync(string organizationId, string id, bool forUpdate, CancellationToken ct);

    Task<string?> UserIdByEmailAsync(string email, CancellationToken ct);

    Task<(string Id, bool Expired)?> WaitingInvitationAsync(string organizationId, string email, string role, string? branchId, CancellationToken ct);

    Task WithdrawInvitationAsync(string id, CancellationToken ct);

    /// <summary>Adds an invitation that is valid for seven days.</summary>
    Task InsertInvitationAsync(NewInvitation invitation, CancellationToken ct);

    Task<OpenInvitation?> OpenInvitationAsync(string tokenHash, bool forUpdate, CancellationToken ct);

    /// <summary>The provider identity of an account that may confirm itself with its password now.</summary>
    Task<string?> ConfirmableAccountAsync(string userId, CancellationToken ct);

    Task AcceptInvitationAsync(string id, string userId, CancellationToken ct);

    /// <summary>The branch of the organization an acceptance is recorded in.</summary>
    Task<string?> PlaceOfAsync(string userId, string organizationId, string? branchId, CancellationToken ct);
}
