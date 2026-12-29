using System.Collections.Frozen;

namespace Forge.SharedKernel.Access;

/// <summary>A role in an organization. <paramref name="Legacy"/> is the one role an account has in <c>forge.users</c>.</summary>
public sealed record AccessRole(string Key, string Name, int Rank, IReadOnlyList<string> Scopes, string Legacy);

/// <summary>One permission: which roles always have it, have it unless switched off, or may be given it.</summary>
public sealed record PermissionRow(
    string Key, string Area, string Name, IReadOnlyList<string> Full, IReadOnlyList<string> On, IReadOnlyList<string> Off, IReadOnlyList<string> Today);

/// <summary>
/// One role of one person: in one branch, or in the whole organization (no branch). Changes are the permissions switched on
/// (true) or off (false) for this assignment only.
/// </summary>
public sealed record RoleGrant(string Role, string? BranchId, IReadOnlyDictionary<string, bool> Changes);

/// <summary>
/// What roles and assignments add up to: the C# half of <c>apps/web/src/shared/lib/permissions.ts</c>. The rows come from
/// packages/api-contract/permissions.json, for both.
/// </summary>
public static partial class PermissionCatalogue
{
    /// <summary>Its own class, so it is built after the generated rows: two files of one class have no order.</summary>
    private static class Index
    {
        public static readonly FrozenDictionary<string, AccessRole> Roles = RoleRows.ToFrozenDictionary(r => r.Key, StringComparer.Ordinal);

        public static readonly FrozenDictionary<string, PermissionRow> Permissions = PermissionRows.ToFrozenDictionary(p => p.Key, StringComparer.Ordinal);

        public static readonly FrozenDictionary<string, string> Operations = OperationRows.ToFrozenDictionary(StringComparer.Ordinal);

        public static readonly FrozenDictionary<string, FrozenSet<string>> Before = RoleRows.Select(r => r.Legacy)
            .Distinct(StringComparer.Ordinal)
            .ToFrozenDictionary(
                role => role,
                role => PermissionRows.Where(p => p.Today.Contains(role, StringComparer.Ordinal)).Select(p => p.Key).ToFrozenSet(StringComparer.Ordinal),
                StringComparer.Ordinal);
    }

    public static IReadOnlyList<AccessRole> AllRoles => RoleRows;

    public static IReadOnlyList<PermissionRow> All => PermissionRows;

    public static IReadOnlyList<string> Areas => AreaRows;

    public static AccessRole? Role(string key) => Index.Roles.GetValueOrDefault(key);

    public static PermissionRow? Permission(string key) => Index.Permissions.GetValueOrDefault(key);

    /// <summary>The permission of an operation, written as in the contract: <c>GET /members/{id}</c>.</summary>
    public static string? ForOperation(string operation) => Index.Operations.GetValueOrDefault(operation);

    public static int RankOf(string role) => Role(role)?.Rank ?? 0;

    /// <summary>What a role could do before permissions existed.</summary>
    public static IReadOnlySet<string> Before(string role) => Index.Before.GetValueOrDefault(role) ?? FrozenSet<string>.Empty;

    /// <summary>Whether an assignment allows something. A change counts only where the catalogue lets it.</summary>
    public static bool Allows(RoleGrant grant, PermissionRow permission)
    {
        ArgumentNullException.ThrowIfNull(grant);
        ArgumentNullException.ThrowIfNull(permission);
        if (permission.Full.Contains(grant.Role, StringComparer.Ordinal))
        {
            return true;
        }

        var on = permission.On.Contains(grant.Role, StringComparer.Ordinal);
        return (on || permission.Off.Contains(grant.Role, StringComparer.Ordinal)) && grant.Changes.GetValueOrDefault(permission.Key, on);
    }

    /// <summary>The permissions in force: from the assignments where the area is switched on, as before everywhere else.</summary>
    public static IReadOnlySet<string> Effective(PermissionMode mode, string roleBefore, IReadOnlyList<RoleGrant>? assignments)
    {
        ArgumentNullException.ThrowIfNull(mode);
        var before = Before(roleBefore);
        return assignments is null
            ? before
            : PermissionRows.Where(p => mode.Areas.Contains(p.Area) ? assignments.Any(a => Allows(a, p)) : before.Contains(p.Key))
                .Select(p => p.Key)
                .ToHashSet(StringComparer.Ordinal);
    }
}

/// <summary>
/// Which areas use the permissions: every one, none, or only the named ones; <paramref name="Compare"/> changes nothing and logs.
/// </summary>
public sealed record PermissionMode(IReadOnlySet<string> Areas, bool Compare)
{
    public const string Setting = "FORGE_PERMISSIONS";

    public static readonly PermissionMode Off = new(FrozenSet<string>.Empty, false);

    /// <summary>Whether any area is decided by assignments, so they have to be read.</summary>
    public bool UsesAssignments => Areas.Count > 0 || Compare;

    /// <summary>Roles &amp; Assignments, invitations and account changes follow the new rules once their area is on.</summary>
    public bool ManagesAssignments => Areas.Contains("accounts");

    /// <summary>Reads <c>FORGE_PERMISSIONS</c>: <c>off</c> (the default), <c>compare</c>, <c>all</c>, or areas such as <c>payments,reports</c>.</summary>
    public static PermissionMode Parse(string? value)
    {
        var words = (value ?? string.Empty).ToLowerInvariant().Split(',', StringSplitOptions.TrimEntries);
        return words.Contains("all")
            ? new PermissionMode(PermissionCatalogue.Areas.ToFrozenSet(StringComparer.Ordinal), false)
            : new PermissionMode(PermissionCatalogue.Areas.Where(words.Contains).ToFrozenSet(StringComparer.Ordinal), words.Contains("compare"));
    }
}
