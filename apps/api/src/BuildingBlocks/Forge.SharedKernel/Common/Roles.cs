using System.Collections.Frozen;

namespace Forge.SharedKernel.Common;

/// <summary>Forge roles and role groups. Port of <c>apps/web/src/server/domain/access.ts</c>.</summary>
public static class Roles
{
    public const string Owner = "owner";
    public const string Manager = "manager";
    public const string Reception = "reception";
    public const string Trainer = "trainer";
    public const string Member = "member";

    /// <summary>All roles, in the canonical order used by the TypeScript implementation.</summary>
    public static readonly IReadOnlyList<string> All = [Owner, Manager, Reception, Trainer, Member];

    /// <summary><c>owners</c> group.</summary>
    public static readonly IReadOnlyList<string> Owners = [Owner];

    /// <summary><c>management</c> group (owner, manager).</summary>
    public static readonly IReadOnlyList<string> Management = [Owner, Manager];

    /// <summary><c>desk</c> group (owner, manager, reception).</summary>
    public static readonly IReadOnlyList<string> Desk = [Owner, Manager, Reception];

    /// <summary><c>payers</c> group: the desk for anybody, a member for their own invoices only.</summary>
    public static readonly IReadOnlyList<string> Payers = [Owner, Manager, Reception, Member];

    /// <summary><c>staff</c> group (owner, manager, reception, trainer).</summary>
    public static readonly IReadOnlyList<string> Staff = [Owner, Manager, Reception, Trainer];

    private static readonly FrozenSet<string> Known = All.ToFrozenSet(StringComparer.Ordinal);

    public static bool IsKnown(string? role) => role is not null && Known.Contains(role);

    /// <summary>
    /// UI permission keys returned in the session payload (<c>sessionUser()</c> in identity/session.ts).
    /// Order is significant for response parity.
    /// </summary>
    public static IReadOnlyList<string> PermissionsFor(string role) => role switch
    {
        Owner => ["overview", "members", "billing", "refunds", "plans", "classes", "trainers", "accounts", "settings", "audit", "retention", "reconciliation", "reports"],
        Manager => ["overview", "members", "billing", "plans", "classes", "trainers", "accounts_limited", "settings_read", "reports"],
        Reception => ["overview", "members", "checkin", "billing_record", "classes"],
        Trainer => ["portal", "classes_own", "workouts", "assessments", "maintenance"],
        Member => ["portal", "classes_read"],
        _ => throw new ArgumentOutOfRangeException(nameof(role), role, "Unknown role."),
    };
}
