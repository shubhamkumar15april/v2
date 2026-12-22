using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary><c>POST /plans/{id}/archive</c> (owners): hides the plan from sale; existing memberships are unaffected.</summary>
public sealed class ArchivePlan(ICurrentSession currentSession, IUnitOfWork unitOfWork, IPlanStore store, IAuditWriter audit)
{
    public Task<PlanArchived> ExecuteAsync(string id, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var p = await store.GetAsync(id, session.BranchId, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing(GetPlan.NotFound);
                await store.ArchiveAsync(p.Id, ct).ConfigureAwait(false);
                await audit.WriteAsync("plan.archived", "plan", p.Id, cancellationToken: ct).ConfigureAwait(false);
                return new PlanArchived(p.Id, false);
            },
            cancellationToken);
    }
}
