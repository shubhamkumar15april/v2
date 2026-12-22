using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Operations.Application.Assets;

/// <summary>
/// <c>POST /assets</c> (management): new assets start in service. Validation order: assetTag, name, location,
/// serialNumber, purchaseDate, warrantyUntil.
/// </summary>
public sealed class CreateAsset(ICurrentSession currentSession, IUnitOfWork unitOfWork, IAssetStore store, IAuditWriter audit, IClock clock)
{
    public Task<AssetRecord> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var asset = new AssetRecord(
                    ForgeId.New("ast"),
                    Input.RequiredString(Input.Get(input, "assetTag"), "assetTag", 64),
                    Input.RequiredString(Input.Get(input, "name"), "name"),
                    Input.Optional(Input.Get(input, "location"), "location") ?? string.Empty,
                    "in_service",
                    1);
                var serialNumber = Input.Optional(Input.Get(input, "serialNumber"), "serialNumber", 128);
                var purchaseDate = OptionalDay(input, "purchaseDate");
                var warrantyUntil = OptionalDay(input, "warrantyUntil");
                await store.InsertAsync(new NewAsset(asset, session.BranchId, serialNumber, purchaseDate, warrantyUntil, clock.GetCurrentInstant()), ct)
                    .ConfigureAwait(false);
                await audit.WriteAsync("asset.created", "asset", asset.Id, cancellationToken: ct).ConfigureAwait(false);
                return asset;
            },
            cancellationToken);
    }

    private static string? OptionalDay(JsonElement input, string field)
    {
        var raw = Input.Get(input, field);
        return Input.IsTruthy(raw) ? Input.Day(raw, field) : null;
    }
}
