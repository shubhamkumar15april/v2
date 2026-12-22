using NodaTime;

namespace Forge.Application.Abstractions;

/// <summary>
/// Public contract of the Memberships module: the C# port of <c>forge.member_access_status</c> for other modules
/// (reports), which may not reference Memberships directly.
/// </summary>
public interface IMemberAccessStatusReader
{
    /// <summary>Access status by member id on <paramref name="day"/>; members not found are absent.</summary>
    Task<IReadOnlyDictionary<string, string>> GetAsync(
        string branchId, IReadOnlyCollection<string> memberIds, LocalDate day, CancellationToken cancellationToken);
}
