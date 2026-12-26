using Forge.Application.Abstractions;
using Forge.Modules.Operations.Application.Assets;

namespace Forge.Modules.Operations.Infrastructure;

/// <summary>SQL from operations.ts (assets).</summary>
internal sealed class AssetStore(ISqlExecutor sql) : IAssetStore
{
    private const string AssetFields = "id,asset_tag AS \"assetTag\",name,location,status,version";

    private const string InsertSql = """
        INSERT INTO forge.assets (id,branch_id,asset_tag,name,location,status,version,serial_number,purchase_date,warranty_until,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,1,$7,$8,$9,$10)
        """;

    public Task<IReadOnlyList<AssetListItem>> ListAsync(string branchId, AssetCursor? after, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"""
            SELECT {AssetFields},serial_number AS "serialNumber" FROM forge.assets
            WHERE branch_id=$1 AND ($2::text IS NULL OR (asset_tag,id) > ($2::text,$3::text)) ORDER BY asset_tag,id LIMIT $4
            """,
            [branchId, after?.AssetTag, after?.Id, take],
            row => new AssetListItem(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5),
                row.IsDBNull(6) ? null : row.GetString(6)),
            cancellationToken);

    public Task<AssetRecord?> LockAsync(string id, string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"SELECT {AssetFields} FROM forge.assets WHERE id=$1 AND branch_id=$2 FOR UPDATE",
            [id, branchId],
            row => new AssetRecord(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5)),
            cancellationToken);

    public Task InsertAsync(NewAsset asset, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(asset);
        var a = asset.Asset;
        return sql.ExecuteAsync(
            InsertSql,
            [a.Id, asset.BranchId, a.AssetTag, a.Name, a.Location, a.Status, asset.SerialNumber, asset.PurchaseDate, asset.WarrantyUntil, asset.CreatedAt],
            cancellationToken);
    }

    public Task UpdateAsync(AssetRecord asset, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(asset);
        return sql.ExecuteAsync(
            "UPDATE forge.assets SET name=$2,location=$3,status=$4,version=$5 WHERE id=$1",
            [asset.Id, asset.Name, asset.Location, asset.Status, asset.Version],
            cancellationToken);
    }
}
