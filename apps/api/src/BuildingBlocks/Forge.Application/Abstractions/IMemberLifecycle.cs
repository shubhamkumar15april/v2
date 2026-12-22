using NodaTime;

namespace Forge.Application.Abstractions;

/// <summary>
/// Public contract of the Memberships module: <c>reconcileMember()</c> (the C# port of <c>forge.reconcile_member</c>)
/// for modules that must bring a member's memberships up to date first (check-ins, bookings), which may not reference
/// Memberships directly.
/// </summary>
public interface IMemberLifecycle
{
    /// <summary>Applies every due membership transition up to <paramref name="today"/>; returns how many were applied.</summary>
    Task<int> ReconcileAsync(string branchId, string memberId, LocalDate today, string timeZone, CancellationToken cancellationToken);
}
