using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Organization.Domain;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Organization.Application.Branches;

/// <summary>
/// POST /branches (owners): a new branch with unspecified fields copied from the current one, its policies and
/// workspace preferences copied too, and every active owner assigned to it.
/// </summary>
public sealed class CreateBranch(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IOrganizationStore store,
    IRoleAssignments assignments,
    PermissionMode mode,
    IDataScope scope,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    public async Task<BranchCreated> ExecuteAsync(JsonElement body, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        Input.RequireObject(body);
        Input.RequiredString(Input.Get(body, "name"), "name", 200);
        var values = BranchInput.Read(body, await branches.CurrentAsync(cancellationToken).ConfigureAwait(false));
        if (!await assignments.MayAtAsync(Permissions.BranchesCreate, branchId: null, cancellationToken).ConfigureAwait(false))
        {
            throw Problem.Forbidden("Only somebody with a role in the whole organization can add a branch.");
        }

        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                await store.LockAsync("forge-branch-names", ct).ConfigureAwait(false);
                if (await store.BranchNameTakenAsync(values.Name, exceptId: null, ct).ConfigureAwait(false))
                {
                    throw Problem.Conflict("A branch with this name already exists.");
                }

                var branchId = ForgeId.New("br");
                await scope.LimitToAsync(DataScope.ForSession(actor, branchId), ct).ConfigureAwait(false);
                await store.InsertBranchAsync(branchId, values, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                var organizationId = await assignments.ReadyAsync(ct).ConfigureAwait(false)
                    ? actor.Access.OrganizationId ?? IRoleAssignments.MainOrganization
                    : null;
                var owners = await store.SeedBranchAsync(branchId, actor.BranchId, actor.UserId, BranchPolicies.DefaultJson, organizationId, byRole: !mode.ManagesAssignments, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "branch.created",
                    "branch",
                    branchId,
                    new Dictionary<string, object?> { ["name"] = values.Name, ["currency"] = values.Currency, ["timeZone"] = values.TimeZone },
                    new AuditActor(actor.UserId, actor.Role, branchId),
                    ct).ConfigureAwait(false);
                return new BranchCreated(new CreatedBranch(
                    branchId, values.Name, values.TimeZone, values.Currency, values.DefaultCountryCode, values.FinancialYearStartMonth,
                    IsDefault: false, ActiveMembers: 0, StaffCount: owners, IsCurrent: false));
            },
            cancellationToken).ConfigureAwait(false);
    }
}
