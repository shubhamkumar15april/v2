using Forge.SharedKernel.Access;

namespace Forge.Application.Abstractions;

/// <summary>One role a person holds now.</summary>
public sealed record LiveAssignment(string Id, string Role, string? BranchId, int Version, IReadOnlyDictionary<string, bool> Changes)
{
    public RoleGrant Grant => new(Role, BranchId, Changes);
}

/// <summary>A role somebody got (<c>role.assigned</c>) or lost (<c>role.revoked</c>).</summary>
public sealed record RoleChange(string Action, string Role, string? BranchId);

/// <summary>Whether a person has a permission in a branch, or in the whole organization (null).</summary>
public delegate bool Reach(string permission, string? branchId);

/// <summary>
/// The assignments behind the permissions, and who may give which. Port of <c>server/services/assignments.ts</c> and
/// <c>authority.ts</c>. Writes run inside the caller's transaction.
/// </summary>
public interface IRoleAssignments
{
    /// <summary>The organization of everything from before organizations, and of a new installation's first branch.</summary>
    const string MainOrganization = "org_main";

    /// <summary>Whether the database has the organization tables. Without them everything works as it did before.</summary>
    Task<bool> ReadyAsync(CancellationToken cancellationToken);

    Task<StoredAccess?> StoredAsync(string userId, string branchId, CancellationToken cancellationToken);

    Task<IReadOnlyList<LiveAssignment>> LiveAsync(string organizationId, string userId, bool forUpdate, CancellationToken cancellationToken);

    Task JoinAsync(string organizationId, string userId, CancellationToken cancellationToken);

    Task<string> AddAsync(string organizationId, string userId, string role, string? branchId, string? by, CancellationToken cancellationToken);

    Task EndAsync(IReadOnlyList<string> ids, string? by, CancellationToken cancellationToken);

    /// <summary>Gives a person the assignments that mean the same as one role in a list of branches. Answers with what changed.</summary>
    Task<IReadOnlyList<RoleChange>> AssignLikeAccountAsync(string organizationId, string userId, string role, IReadOnlyList<string> branchIds, string? by, CancellationToken cancellationToken);

    /// <summary>The other way round: the branches an account may open, and its one role, after an assignment changed.</summary>
    Task AccountLikeAssignmentsAsync(string userId, CancellationToken cancellationToken);

    /// <summary>Whether somebody active heads the organization. Nobody does until the first one is named.</summary>
    Task<bool> HasHeadAsync(string organizationId, CancellationToken cancellationToken);

    /// <summary>Whether the signed-in person has a permission in a branch, or in the whole organization (null).</summary>
    Task<bool> MayAtAsync(string permission, string? branchId, CancellationToken cancellationToken);

    /// <summary>
    /// What a person may do in each place, from one read of their assignments: for lists, where asking
    /// <see cref="MayAtAsync"/> for every row would mean a query for every row.
    /// </summary>
    Task<Reach> ReachOfAsync(string organizationId, string userId, string role, CancellationToken cancellationToken);

    /// <summary>
    /// The branches of the signed-in person's organization where they have a permission: for reads that cross branches.
    /// Working in a branch (<c>user_branches</c>) says nothing about what a person may see there.
    /// </summary>
    Task<IReadOnlyList<string>> BranchesWhereAsync(string permission, CancellationToken cancellationToken);

    /// <summary>Refuses to give a role that is above, or a place that is outside, what the signed-in person may give.</summary>
    Task NeedAssignAsync(string role, IEnumerable<string?> branchIds, CancellationToken cancellationToken);

    /// <summary>Refuses to change the account of somebody whose role the signed-in person could not have given.</summary>
    Task NeedManageAsync(string userId, CancellationToken cancellationToken);

    /// <summary>Call it inside the transaction, before <paramref name="userId"/> stops being an active Organization Head.</summary>
    Task LastHeadGuardAsync(string organizationId, string userId, CancellationToken cancellationToken);
}
