namespace Forge.Modules.Operations.Application.Maintenance;

/// <summary>One row of <c>GET /maintenance</c>; <see cref="Overdue"/> is relative to today in the branch time zone.</summary>
public sealed record MaintenanceTaskItem(
    string Id, string AssetId, string Description, string DueOn, string Status, string? AssigneeUserId, bool Overdue, int Version);

public sealed record MaintenanceTaskPage(IReadOnlyList<MaintenanceTaskItem> Items, string? NextCursor);

/// <summary>Keyset of the task list: unfinished tasks first, then due date and id.</summary>
public sealed record MaintenanceCursor(bool Done, string DueOn, string Id);

/// <summary><c>POST /maintenance</c> response (201).</summary>
public sealed record MaintenanceTaskCreated(string Id, string AssetId, string Description, string DueOn, string Status, int Version);

/// <summary><c>PATCH /maintenance/{id}</c> response; the version is also the ETag.</summary>
public sealed record MaintenanceTaskUpdated(string Id, string Status, string? AssigneeUserId, int Version);
