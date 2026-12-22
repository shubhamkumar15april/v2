using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary>
/// <c>POST /plans/{id}/versions</c> (owners): appends the next price version (plan row locked). Currency and
/// effectiveFrom are required here; existing memberships keep the version they were sold on.
/// </summary>
public sealed class AddPlanVersion(
    ICurrentSession currentSession, IUnitOfWork unitOfWork, IPlanStore store, IBranchDirectory branches, IAuditWriter audit, IClock clock)
{
    public Task<PlanVersionCreated> ExecuteAsync(string id, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var p = await store.GetAsync(id, session.BranchId, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing(GetPlan.NotFound);
                var latest = await store.LatestVersionNoAsync(p.Id, ct).ConfigureAwait(false);
                var version = await PlanVersionInput.ReadAsync(input, p.Id, latest + 1, initial: false, branches, clock, ct).ConfigureAwait(false);
                await store.InsertVersionAsync(version, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                await audit.WriteAsync(
                        "plan.version_created", "plan", p.Id, new Dictionary<string, object?> { ["versionNo"] = version.VersionNo }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return version;
            },
            cancellationToken);
    }
}
