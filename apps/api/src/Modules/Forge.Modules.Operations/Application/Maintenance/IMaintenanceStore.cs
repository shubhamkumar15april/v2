using NodaTime;

namespace Forge.Modules.Operations.Application.Maintenance;

public interface IMaintenanceStore
{
    Task<IReadOnlyList<MaintenanceTaskItem>> ListAsync(string branchId, string today, MaintenanceCursor? after, int take, CancellationToken cancellationToken);

    Task<bool> AssetExistsAsync(string assetId, string branchId, CancellationToken cancellationToken);

    /// <summary>True when the user is an active, non-member user of the branch.</summary>
    Task<bool> IsAssignableStaffAsync(string branchId, string userId, CancellationToken cancellationToken);

    Task InsertAsync(NewMaintenanceTask task, CancellationToken cancellationToken);

    Task<MaintenanceTaskForUpdate?> LockAsync(string id, string branchId, CancellationToken cancellationToken);

    Task UpdateAsync(string id, string status, string? assigneeUserId, CancellationToken cancellationToken);
}

public sealed record NewMaintenanceTask(
    string Id, string BranchId, string AssetId, string Description, string DueOn, string? AssigneeUserId, string CreatedBy, Instant CreatedAt);

public sealed record MaintenanceTaskForUpdate(string Id, int Version, string Status, string? AssigneeUserId);
