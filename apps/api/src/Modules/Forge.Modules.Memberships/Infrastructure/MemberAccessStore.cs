using Forge.Application.Abstractions;
using Forge.Modules.Memberships.Application.Access;
using Forge.Modules.Memberships.Domain;
using Forge.SharedKernel.Common;

namespace Forge.Modules.Memberships.Infrastructure;

/// <summary>Members and their memberships for <see cref="MemberAccessStatuses"/>, one query for any number of members.</summary>
internal sealed class MemberAccessStore(ISqlExecutor sql) : IMemberAccessStore
{
    private const string LoadSql = """
        SELECT m.id,m.status,s.status,s.start_date::text,s.end_date::text,
          greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st WHERE st.branch_id=$1 AND st.key='policies'),0),0)
        FROM forge.members m
        LEFT JOIN forge.memberships s ON s.branch_id=m.branch_id AND s.member_id=m.id
        WHERE m.branch_id=$1 AND m.id=ANY($2)
        ORDER BY m.id
        """;

    public async Task<IReadOnlyList<MemberMemberships>> LoadAsync(string branchId, IReadOnlyCollection<string> memberIds, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(memberIds);
        var rows = await sql.QueryAsync(
            LoadSql,
            [branchId, memberIds.ToArray()],
            row => (
                Id: row.GetString(0),
                MemberStatus: row.GetString(1),
                Period: row.IsDBNull(2) ? null : new MembershipPeriod(row.GetString(2), GymCalendar.ParseDate(row.GetString(3)), GymCalendar.ParseDate(row.GetString(4))),
                Grace: row.GetInt32(5)),
            cancellationToken).ConfigureAwait(false);
        return rows
            .GroupBy(r => r.Id, StringComparer.Ordinal)
            .Select(g => new MemberMemberships(g.Key, g.First().MemberStatus, g.Where(r => r.Period is not null).Select(r => r.Period!).ToList(), g.First().Grace))
            .ToList();
    }
}
