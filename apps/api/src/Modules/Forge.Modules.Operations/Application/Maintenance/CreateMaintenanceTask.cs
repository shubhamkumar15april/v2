using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Operations.Application.Maintenance;

/// <summary><c>POST /maintenance</c> (management): a task on an asset of the branch, optionally assigned to staff.</summary>
public sealed class CreateMaintenanceTask(ICurrentSession currentSession, IUnitOfWork unitOfWork, IMaintenanceStore store, IAuditWriter audit, IClock clock)
{
    public Task<MaintenanceTaskCreated> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var task = new MaintenanceTaskCreated(
            ForgeId.New("mt"),
            Input.RequiredString(Input.Get(input, "assetId"), "assetId", 64),
            Input.RequiredString(Input.Get(input, "description"), "description", 500),
            Input.Day(Input.Get(input, "dueOn"), "dueOn"),
            "open",
            1);
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                if (!await store.AssetExistsAsync(task.AssetId, session.BranchId, ct).ConfigureAwait(false))
                {
                    throw Problem.Missing("Asset not found.");
                }

                var assignee = await MaintenanceAssignee.ResolveAsync(store, session.BranchId, Input.Get(input, "assigneeUserId"), ct).ConfigureAwait(false);
                await store.InsertAsync(
                    new NewMaintenanceTask(task.Id, session.BranchId, task.AssetId, task.Description, task.DueOn, assignee, session.UserId, clock.GetCurrentInstant()),
                    ct).ConfigureAwait(false);
                await audit.WriteAsync("maintenance.created", "maintenance_task", task.Id, cancellationToken: ct).ConfigureAwait(false);
                return task;
            },
            cancellationToken);
    }
}
