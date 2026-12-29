using System.Collections.Frozen;

namespace Forge.SharedKernel.Access;

/// <summary>What the database says about a signed-in person's place in the organization of the branch they are in.</summary>
public sealed record StoredAccess(string OrganizationId, string OrganizationName, IReadOnlyList<RoleGrant> Assignments, bool? RequireTwoStep = null);

/// <summary>
/// What a session may do. Port of <c>accessFields()</c> in <c>server/domain/permissions.ts</c>. Role is the account's one role,
/// or what they are in this branch once assignments decide. Everywhere is what they may do in every branch, from their roles in
/// the whole organization. Differences is filled only while comparing: what the assignments would decide differently.
/// </summary>
public sealed record SessionAccess(
    string Role,
    IReadOnlyList<string> Roles,
    IReadOnlySet<string> Permissions,
    IReadOnlySet<string> Everywhere,
    string? OrganizationId,
    string? OrganizationName,
    IReadOnlySet<string> Differences,
    PermissionMode Mode)
{
    /// <summary>The roles that run an organization or a branch: the ones its Head can ask two-step sign-in of.</summary>
    public static FrozenSet<string> TwoStepRoles { get; } = FrozenSet.Create(StringComparer.Ordinal, "org_head", "owner", "manager");

    /// <summary>The organization asks two-step sign-in of this person.</summary>
    public bool TwoStepRequired { get; init; }

    public static SessionAccess Of(string role, StoredAccess? stored, PermissionMode mode)
    {
        ArgumentNullException.ThrowIfNull(mode);
        var none = FrozenSet<string>.Empty;
        if (stored is null || !mode.UsesAssignments)
        {
            var before = PermissionCatalogue.Before(role);
            return new SessionAccess(role, [role], before, role == "owner" ? before : none, null, null, none, mode);
        }

        var assignments = stored.Assignments;
        var roles = assignments.Select(a => a.Role).Distinct(StringComparer.Ordinal).ToList();
        var permissions = PermissionCatalogue.Effective(mode, role, assignments);
        var strongest = roles.MaxBy(PermissionCatalogue.RankOf);
        var inForce = mode.ManagesAssignments;
        IReadOnlySet<string> everywhere = inForce
            ? PermissionCatalogue.Effective(mode, role, assignments.Where(a => a.BranchId is null).ToList())
            : role == "owner" ? permissions : none;
        IReadOnlySet<string> differences = mode.Compare
            ? PermissionCatalogue.All.Where(p => assignments.Any(a => PermissionCatalogue.Allows(a, p)) != permissions.Contains(p.Key))
                .Select(p => p.Key)
                .ToHashSet(StringComparer.Ordinal)
            : none;
        return new SessionAccess(
            inForce && strongest is not null ? PermissionCatalogue.Role(strongest)!.Legacy : role,
            inForce ? roles : [role],
            permissions,
            everywhere,
            stored.OrganizationId,
            stored.OrganizationName,
            differences,
            mode)
        {
            TwoStepRequired = inForce && stored.RequireTwoStep == true && roles.Any(TwoStepRoles.Contains),
        };
    }
}
