using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Operations.Domain;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Operations.Application.Assets;

/// <summary><c>PATCH /assets/{id}</c> (management, If-Match): name, location and status; omitted or null fields are kept.</summary>
public sealed class UpdateAsset(ICurrentSession currentSession, IUnitOfWork unitOfWork, IAssetStore store, IAuditWriter audit)
{
    public Task<AssetRecord> ExecuteAsync(string id, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var existing = await store.LockAsync(id, session.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Asset not found.");
                EntityVersion.Match(ifMatch, existing.Version);
                var name = Input.Get(input, "name");
                var location = Input.Get(input, "location");
                var status = Input.Get(input, "status");
                var updated = existing with
                {
                    Version = existing.Version + 1,
                    Name = Input.IsNullish(name) ? existing.Name : Input.RequiredString(name, "name"),
                    Location = Input.IsNullish(location) ? existing.Location : Input.Optional(location, "location") ?? string.Empty,
                    Status = Input.IsNullish(status) ? existing.Status : Input.Choice(status, "status", OperationsRules.AssetStatuses),
                };
                await store.UpdateAsync(updated, ct).ConfigureAwait(false);
                await audit.WriteAsync("asset.updated", "asset", updated.Id, cancellationToken: ct).ConfigureAwait(false);
                return updated;
            },
            cancellationToken);
    }
}
