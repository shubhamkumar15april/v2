using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Operations.Domain;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Operations.Application.Maintenance;

/// <summary>
/// <c>PATCH /maintenance/{id}</c> (owner, manager, trainer; If-Match). Management may edit any task and reassign it;
/// a trainer may update only tasks assigned to them. Completing a task stamps <c>completed_at</c> once.
/// </summary>
public sealed class UpdateMaintenanceTask(ICurrentSession currentSession, IUnitOfWork unitOfWork, IMaintenanceStore store, IAuditWriter audit)
{
    public Task<MaintenanceTaskUpdated> ExecuteAsync(string id, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var isManagement = session.Can(Permissions.AssetsManage);
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var task = await store.LockAsync(id, session.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Maintenance task not found.");
                if (!isManagement && session.UserId != task.AssigneeUserId)
                {
                    throw Problem.Forbidden("Only management or the assigned trainer may update maintenance tasks.");
                }

                EntityVersion.Match(ifMatch, task.Version);
                var statusRaw = Input.Get(input, "status");
                var status = Input.IsNullish(statusRaw) ? task.Status : Input.Choice(statusRaw, "status", OperationsRules.MaintenanceStatuses);
                var assigneeRaw = Input.Get(input, "assigneeUserId");
                var assignee = !Input.IsNullish(assigneeRaw) && isManagement
                    ? await MaintenanceAssignee.ResolveAsync(store, session.BranchId, assigneeRaw, ct).ConfigureAwait(false)
                    : task.AssigneeUserId;
                await store.UpdateAsync(task.Id, status, assignee, ct).ConfigureAwait(false);
                await audit.WriteAsync("maintenance.updated", "maintenance_task", task.Id, new Dictionary<string, object?> { ["status"] = status }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return new MaintenanceTaskUpdated(task.Id, status, assignee, task.Version + 1);
            },
            cancellationToken);
    }
}
