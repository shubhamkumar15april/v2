using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Organization.Application.Audit;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Organization.Application.Branches;

/// <summary>GET /branches/{id}/history (owners): who changed a branch and when, newest first.</summary>
public sealed class ListBranchHistory(IRoleAssignments assignments, IKeysetCursorCodec cursors, IOrganizationStore store)
{
    /// <summary>The audit actions that changed a branch or its set-up. Routine work recorded against a branch is not among them.</summary>
    private static readonly string[] ChangeActions =
    [
        "setup.completed",
        "branch.created",
        "branch.closed",
        "branch.reopened",
        "settings.updated",
        "integration.provider_updated",
        "biometric.connector_updated",
    ];

    public async Task<BranchHistoryPage> ExecuteAsync(string branchId, QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        _ = await store.BranchAsync(branchId, forUpdate: false, cancellationToken).ConfigureAwait(false) ?? throw Problem.Missing("Branch not found.");
        if (!await assignments.MayAtAsync(Permissions.BranchesManage, branchId, cancellationToken).ConfigureAwait(false))
        {
            throw Problem.Missing("Branch not found.");
        }

        var pageSize = Input.Limit(query.Get("limit"));
        var filterKey = cursors.FilterKey("branch-history", branchId);
        var after = cursors.Decode<AuditCursor>(query.Get("cursor"), filterKey);
        var rows = await store.BranchHistoryAsync(branchId, ChangeActions, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows, pageSize, filterKey, row => new AuditCursor(row.OccurredAt, row.Id));
        return new BranchHistoryPage(page.Items, page.NextCursor);
    }
}
