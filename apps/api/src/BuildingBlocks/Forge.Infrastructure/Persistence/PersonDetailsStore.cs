using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Persistence;

internal sealed class PersonDetailsStore(ISqlExecutor sql) : IPersonDetailsStore
{
    private const string NotReady =
        "The extra details (date of birth, address, emergency contact and so on) need the latest database update first. Leave them empty to save without them.";

    public async Task SaveAsync(PersonRecord record, string id, PersonDetails? details, CancellationToken cancellationToken)
    {
        if (details is null)
        {
            return;
        }

        if (!await ColumnReadyAsync(cancellationToken).ConfigureAwait(false))
        {
            if (details.IsEmpty)
            {
                return;
            }

            throw Problem.Conflict(NotReady);
        }

        await sql.ExecuteAsync(
            record == PersonRecord.Member
                ? "UPDATE forge.members SET details=$2::jsonb WHERE id=$1"
                : "UPDATE forge.leads SET details=$2::jsonb WHERE id=$1",
            [id, details.ToStored()],
            cancellationToken).ConfigureAwait(false);
    }

    public async Task ClearMemberAsync(string branchId, string memberId, CancellationToken cancellationToken)
    {
        if (!await ColumnReadyAsync(cancellationToken).ConfigureAwait(false))
        {
            return;
        }

        await sql.ExecuteAsync("UPDATE forge.members SET details='{}' WHERE id=$1", [memberId], cancellationToken).ConfigureAwait(false);
        await sql.ExecuteAsync(
            "UPDATE forge.leads SET details='{}' WHERE branch_id=$1 AND converted_member_id=$2", [branchId, memberId], cancellationToken)
            .ConfigureAwait(false);
    }

    private Task<bool> ColumnReadyAsync(CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='forge.members'::regclass AND attname='details'
              AND NOT attisdropped)
            """,
            [],
            row => row.GetBoolean(0),
            cancellationToken);
}
