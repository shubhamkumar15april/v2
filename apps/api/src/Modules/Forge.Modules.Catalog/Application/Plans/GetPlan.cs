using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary><c>GET /plans/{id}</c> (desk): the plan and its versions by version number.</summary>
public sealed class GetPlan(ICurrentSession currentSession, IPlanStore store)
{
    public const string NotFound = "Plan not found.";

    public async Task<PlanDetail> ExecuteAsync(string id, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var p = await store.GetAsync(id, session.BranchId, forUpdate: false, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing(NotFound);
        var versions = await store.ListVersionsAsync(p.Id, cancellationToken).ConfigureAwait(false);
        return new PlanDetail(p.Id, p.Name, p.Description, p.Active, p.Version, versions);
    }
}
