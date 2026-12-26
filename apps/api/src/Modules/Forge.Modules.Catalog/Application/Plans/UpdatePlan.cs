using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary>
/// <c>PATCH /plans/{id}</c> (owners, If-Match): name, description and <c>active: false</c> (archive: the plan is taken off sale,
/// existing memberships are unaffected, and it cannot be put back). Omitted or null fields are kept. Prices change through new versions, never in place.
/// </summary>
public sealed class UpdatePlan(ICurrentSession currentSession, IUnitOfWork unitOfWork, IPlanStore store, IAuditWriter audit)
{
    public Task<PlanRecord> ExecuteAsync(string id, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var p = await store.LockAsync(id, session.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Plan not found.");
                EntityVersion.Match(ifMatch, p.Version);
                var rawName = Input.Get(input, "name");
                var rawDescription = Input.Get(input, "description");
                var name = Input.IsNullish(rawName) ? p.Name : Input.RequiredString(rawName, "name");
                var description = Input.IsNullish(rawDescription)
                    ? p.Description
                    : Input.Optional(rawDescription, "description", 1000) ?? string.Empty;
                var active = Input.Get(input, "active");
                var archive = !Input.IsNullish(active);
                if (archive && active is not { ValueKind: JsonValueKind.False })
                {
                    throw Problem.Invalid("active can only be set to false.");
                }

                await store.UpdateAsync(p.Id, name, description, archive, ct).ConfigureAwait(false);
                if (!archive || !Input.IsNullish(rawName) || !Input.IsNullish(rawDescription))
                {
                    await audit.WriteAsync("plan.updated", "plan", p.Id, cancellationToken: ct).ConfigureAwait(false);
                }

                if (archive)
                {
                    await audit.WriteAsync("plan.archived", "plan", p.Id, cancellationToken: ct).ConfigureAwait(false);
                }

                return p with { Name = name, Description = description, Active = !archive && p.Active, Version = p.Version + 1 };
            },
            cancellationToken);
    }
}
