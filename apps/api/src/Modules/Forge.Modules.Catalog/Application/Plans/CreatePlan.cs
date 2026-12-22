using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary>
/// <c>POST /plans</c> (owners): the plan and its first price version in one transaction. Validation order: name,
/// description, then the version fields (<see cref="PlanVersionInput"/>).
/// </summary>
public sealed class CreatePlan(
    ICurrentSession currentSession, IUnitOfWork unitOfWork, IPlanStore store, IBranchDirectory branches, IAuditWriter audit, IClock clock)
{
    public Task<PlanCreated> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var name = Input.RequiredString(Input.Get(input, "name"), "name");
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var plan = new PlanRecord(
                    ForgeId.New("pl"), name, Input.Optional(Input.Get(input, "description"), "description", 1000) ?? string.Empty, true, 1);
                var now = clock.GetCurrentInstant();
                await store.InsertAsync(plan, session.BranchId, now, ct).ConfigureAwait(false);
                var version = await PlanVersionInput.ReadAsync(input, plan.Id, 1, initial: true, branches, clock, ct).ConfigureAwait(false);
                await store.InsertVersionAsync(version, now, ct).ConfigureAwait(false);
                await audit.WriteAsync("plan.created", "plan", plan.Id, cancellationToken: ct).ConfigureAwait(false);
                return new PlanCreated(
                    plan.Id, plan.Name, plan.Active, plan.Version,
                    new PlanVersionSummary(version.Id, version.VersionNo, version.DurationDays, version.PriceMinor, version.Currency));
            },
            cancellationToken);
    }
}
