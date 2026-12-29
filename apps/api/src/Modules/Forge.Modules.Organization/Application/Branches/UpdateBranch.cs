using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Organization.Application.Branches;

/// <summary>
/// PATCH /branches/{id} (owners, If-Match): the fields of any branch, and closing or reopening it. A closed branch keeps
/// its records and its staff but takes no new business. Closing, reopening and a new UPI payee take the Owner's own
/// password. A closure is the <c>closure</c> row of the branch's settings, which exists only while it is closed.
/// </summary>
public sealed class UpdateBranch(
    ICurrentSession currentSession,
    IOrganizationStore store,
    IRoleAssignments assignments,
    BranchEditor editor,
    IUnitOfWork unitOfWork,
    IOwnerStepUp stepUp,
    IAuditWriter audit,
    IClock clock)
{
    private const string ClosureKey = "closure";

    public async Task<BranchSummary> ExecuteAsync(string branchId, string? ifMatch, JsonElement body, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        Input.RequireObject(body);
        var closedInput = Input.Get(body, "closed");
        bool? closing = Input.IsNullish(closedInput)
            ? null
            : closedInput!.Value.ValueKind switch
            {
                JsonValueKind.True => true,
                JsonValueKind.False => false,
                _ => throw Problem.Invalid("closed must be true or false."),
            };
        var before = await FindAsync(branchId, forUpdate: false, cancellationToken).ConfigureAwait(false);
        if (!await assignments.MayAtAsync(Permissions.BranchesManage, branchId, cancellationToken).ConfigureAwait(false))
        {
            throw Problem.Missing("Branch not found.");
        }

        EntityVersion.Match(ifMatch, before.Version);
        var wasClosed = (await store.SettingsAsync(branchId, [ClosureKey], cancellationToken).ConfigureAwait(false)).Count > 0;
        var closureChanges = closing is { } target && target != wasClosed;
        var reason = closureChanges && closing == true ? Input.RequiredString(Input.Get(body, "closeReason"), "closeReason", 300) : null;
        var payeeConfirmed = await editor.ChangesPayeeAsync(before, body, cancellationToken).ConfigureAwait(false);
        if (closureChanges)
        {
            await stepUp.VerifyAsync(body, closing == true ? "branch.close" : "branch.reopen", cancellationToken).ConfigureAwait(false);
        }
        else if (payeeConfirmed)
        {
            await stepUp.VerifyAsync(body, "branch.payment_payee", cancellationToken).ConfigureAwait(false);
        }

        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                if (closureChanges)
                {
                    // One closure at a time, so two Owners cannot close the last two open branches together.
                    await store.LockAsync("forge-branch-closure", ct).ConfigureAwait(false);
                }

                var branch = await FindAsync(branchId, forUpdate: true, ct).ConfigureAwait(false);

                // Every closure moves the version on, so the state read above still holds when this passes.
                EntityVersion.Match(ifMatch, branch.Version);
                var changedFields = await editor.SaveAsync(branch, body, payeeConfirmed, ct).ConfigureAwait(false);
                var actor = new AuditActor(session.UserId, session.Role, branchId);
                if (changedFields.Count > 0)
                {
                    await audit.WriteAsync(
                        "settings.updated", "branch", branchId, new Dictionary<string, object?> { ["changedFields"] = changedFields }, actor, ct)
                        .ConfigureAwait(false);
                }

                if (closureChanges && closing == true)
                {
                    if (!await store.OtherOpenBranchAsync(branchId, ct).ConfigureAwait(false))
                    {
                        throw Problem.Conflict("At least one branch must stay open.", "last-open-branch");
                    }

                    var closure = JsonSerializer.Serialize(new Dictionary<string, string?>
                    {
                        ["closedAt"] = JsTimestamp.Format(clock.GetCurrentInstant()),
                        ["reason"] = reason,
                    });
                    await store.WriteSettingAsync(branchId, ClosureKey, closure, session.UserId, ct).ConfigureAwait(false);
                    await audit.WriteAsync("branch.closed", "branch", branchId, new Dictionary<string, object?> { ["reason"] = reason }, actor, ct)
                        .ConfigureAwait(false);
                }
                else if (closureChanges)
                {
                    await store.DeleteSettingAsync(branchId, ClosureKey, ct).ConfigureAwait(false);
                    await audit.WriteAsync("branch.reopened", "branch", branchId, actor: actor, cancellationToken: ct).ConfigureAwait(false);
                }

                return await store.BranchSummaryAsync(branchId, session.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Branch not found.");
            },
            cancellationToken).ConfigureAwait(false);
    }

    private async Task<BranchInfo> FindAsync(string branchId, bool forUpdate, CancellationToken ct) =>
        await store.BranchAsync(branchId, forUpdate, ct).ConfigureAwait(false) ?? throw Problem.Missing("Branch not found.");
}
