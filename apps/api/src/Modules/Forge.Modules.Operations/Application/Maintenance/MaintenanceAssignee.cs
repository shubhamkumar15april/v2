using System.Text.Json;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Operations.Application.Maintenance;

/// <summary><c>assignee()</c> in operations.ts: an optional user id that must be active staff in the branch.</summary>
internal static class MaintenanceAssignee
{
    public static async Task<string?> ResolveAsync(IMaintenanceStore store, string branchId, JsonElement? value, CancellationToken cancellationToken)
    {
        var userId = Input.Optional(value, "assigneeUserId", 64);
        if (userId is not null && !await store.IsAssignableStaffAsync(branchId, userId, cancellationToken).ConfigureAwait(false))
        {
            throw Problem.Invalid("Assignee must be an active staff user in this branch.");
        }

        return userId;
    }
}
