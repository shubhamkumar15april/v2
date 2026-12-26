using System.Collections.Frozen;
using Forge.Modularity;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;

namespace Forge.Api.Pipeline;

/// <summary>
/// Refuses the operations that start new business in a branch the Owner closed (<c>409 branch-closed</c>). Its records
/// stay readable, and work that winds it down (payments on existing invoices, refunds, voids, freezes, cancellations,
/// cash desk, privacy requests, settings) goes on. The contract marks the same operations with
/// <c>x-forge-closed-branch: refused</c>. Mirrors <c>closedBranchProblem()</c> in <c>server/api/closed-branch.ts</c>.
/// Reviewing a device punch depends on its body, so <c>BiometricPunches.ResolveAsync</c> decides that one.
/// </summary>
public static class ClosedBranchGuard
{
    public static readonly FrozenSet<string> Refused = new[]
    {
        "POST /bookings",
        "POST /check-ins",
        "POST /classes",
        "POST /enrollments",
        "POST /imports/members/preview",
        "POST /imports/{id}/apply",
        "POST /integrations/biometrics/punches/ingest",
        "POST /leads",
        "POST /leads/{id}/convert",
        "POST /members",
        "POST /memberships/{id}/change-plan",
        "POST /memberships/{id}/renew",
        "POST /renewals/auto-run",
        "POST /sales",
    }.ToFrozenSet(StringComparer.Ordinal);

    /// <summary>The refusal, or null. A caller whose role may not use the operation gets the usual 403 instead.</summary>
    public static ForgeProblemException? Check(string method, ForgeAccess access, string routePath, AuthenticatedSession? session)
    {
        ArgumentNullException.ThrowIfNull(access);
        return session is { BranchClosed: true } && access.Roles?.Contains(session.Role) != false && Refused.Contains($"{method} {routePath}")
            ? Problem.BranchClosed()
            : null;
    }
}
