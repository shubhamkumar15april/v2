using Forge.Application.Common;

namespace Forge.Application.Abstractions;

/// <summary>Whose details are stored.</summary>
public enum PersonRecord
{
    Member,
    Lead,
}

/// <summary>Writes <see cref="PersonDetails"/> next to the record saved in the same transaction (services/person-details.ts).</summary>
public interface IPersonDetailsStore
{
    /// <summary>
    /// Replaces the details of a record; null changes nothing. 409 when there is something to store and the database is still
    /// waiting for the column.
    /// </summary>
    Task SaveAsync(PersonRecord record, string id, PersonDetails? details, CancellationToken cancellationToken);

    /// <summary>Anonymizing: empties the details of the member and of the enquiry they came from.</summary>
    Task ClearMemberAsync(string branchId, string memberId, CancellationToken cancellationToken);
}
