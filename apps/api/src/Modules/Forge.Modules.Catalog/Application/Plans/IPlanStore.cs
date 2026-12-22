using NodaTime;

namespace Forge.Modules.Catalog.Application.Plans;

public interface IPlanStore
{
    Task<IReadOnlyList<PlanListItem>> ListAsync(string branchId, int limit, CancellationToken cancellationToken);

    /// <summary>The plan in the branch, or null; <paramref name="forUpdate"/> takes a row lock.</summary>
    Task<PlanRecord?> GetAsync(string id, string branchId, bool forUpdate, CancellationToken cancellationToken);

    Task<IReadOnlyList<PlanVersionItem>> ListVersionsAsync(string planId, CancellationToken cancellationToken);

    Task<int> LatestVersionNoAsync(string planId, CancellationToken cancellationToken);

    Task InsertAsync(PlanRecord plan, string branchId, Instant createdAt, CancellationToken cancellationToken);

    Task InsertVersionAsync(PlanVersionCreated version, Instant createdAt, CancellationToken cancellationToken);

    /// <summary>Sets name and description and increments the version.</summary>
    Task UpdateAsync(string id, string name, string description, CancellationToken cancellationToken);

    /// <summary>Marks the plan inactive and increments the version.</summary>
    Task ArchiveAsync(string id, CancellationToken cancellationToken);
}
