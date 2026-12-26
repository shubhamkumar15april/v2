using NodaTime;

namespace Forge.Modules.Operations.Application.Assets;

public interface IAssetStore
{
    Task<IReadOnlyList<AssetListItem>> ListAsync(string branchId, AssetCursor? after, int take, CancellationToken cancellationToken);

    Task<AssetRecord?> LockAsync(string id, string branchId, CancellationToken cancellationToken);

    Task InsertAsync(NewAsset asset, CancellationToken cancellationToken);

    Task UpdateAsync(AssetRecord asset, CancellationToken cancellationToken);
}

public sealed record NewAsset(
    AssetRecord Asset, string BranchId, string? SerialNumber, string? PurchaseDate, string? WarrantyUntil, Instant CreatedAt);
