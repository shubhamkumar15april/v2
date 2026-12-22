using Forge.Application.Abstractions;
using Forge.Modules.Memberships.Domain;
using NodaTime;

namespace Forge.Modules.Memberships.Application.Access;

public sealed record MemberMemberships(string MemberId, string MemberStatus, IReadOnlyList<MembershipPeriod> Memberships, int GraceDays);

public interface IMemberAccessStore
{
    /// <summary>The members (of the branch) and all their memberships, in one query.</summary>
    Task<IReadOnlyList<MemberMemberships>> LoadAsync(string branchId, IReadOnlyCollection<string> memberIds, CancellationToken cancellationToken);
}

/// <summary>
/// <c>forge.member_access_status()</c> for many members at once: one query, then <see cref="MemberAccess.Status"/>.
/// Members not in the branch are absent from the result (the SQL function returned NULL for them).
/// </summary>
public sealed class MemberAccessStatuses(IMemberAccessStore store) : IMemberAccessStatusReader
{
    public async Task<IReadOnlyDictionary<string, string>> GetAsync(string branchId, IReadOnlyCollection<string> memberIds, LocalDate day, CancellationToken cancellationToken)
    {
        var members = await store.LoadAsync(branchId, memberIds, cancellationToken).ConfigureAwait(false);
        return members.ToDictionary(m => m.MemberId, m => MemberAccess.Status(m.MemberStatus, m.Memberships, day, m.GraceDays), StringComparer.Ordinal);
    }
}
