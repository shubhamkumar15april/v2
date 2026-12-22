using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary>
/// <c>PATCH /plans/{id}</c> (owners, If-Match): name and description; omitted or null fields are kept. Not audited, as in
/// the BFF. Prices change through new versions, never in place.
/// </summary>
public sealed class UpdatePlan(ICurrentSession currentSession, IUnitOfWork unitOfWork, IPlanStore store)
{
    public Task<PlanRecord> ExecuteAsync(string id, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var p = await store.GetAsync(id, session.BranchId, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing(GetPlan.NotFound);
                EntityVersion.Match(ifMatch, p.Version);
                var rawName = Input.Get(input, "name");
                var rawDescription = Input.Get(input, "description");
                var name = Input.IsNullish(rawName) ? p.Name : Input.RequiredString(rawName, "name");
                var description = Input.IsNullish(rawDescription)
                    ? p.Description
                    : Input.Optional(rawDescription, "description", 1000) ?? string.Empty;
                await store.UpdateAsync(p.Id, name, description, ct).ConfigureAwait(false);
                return p with { Name = name, Description = description, Version = p.Version + 1 };
            },
            cancellationToken);
    }
}
