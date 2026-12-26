using NodaTime;

namespace Forge.Modules.Catalog.Application.Plans;

public interface IPlanStore
{
    Task<IReadOnlyList<PlanListItem>> ListAsync(string branchId, PlanCursor? after, int take, CancellationToken cancellationToken);

    /// <summary>Locks and returns the plan in the branch, or null.</summary>
    Task<PlanRecord?> LockAsync(string id, string branchId, CancellationToken cancellationToken);

    Task<int> LatestVersionNoAsync(string planId, CancellationToken cancellationToken);

    Task InsertAsync(PlanRecord plan, string branchId, Instant createdAt, CancellationToken cancellationToken);

    Task InsertVersionAsync(PlanVersionCreated version, Instant createdAt, CancellationToken cancellationToken);

    /// <summary>Sets name and description, marks the plan inactive when archiving, and increments the version.</summary>
    Task UpdateAsync(string id, string name, string description, bool archive, CancellationToken cancellationToken);
}
