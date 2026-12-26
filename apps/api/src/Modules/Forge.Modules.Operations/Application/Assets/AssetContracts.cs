namespace Forge.Modules.Operations.Application.Assets;

/// <summary>One row of <c>GET /assets</c>.</summary>
public sealed record AssetListItem(string Id, string AssetTag, string Name, string Location, string Status, int Version, string? SerialNumber);

public sealed record AssetPage(IReadOnlyList<AssetListItem> Items, string? NextCursor);

/// <summary>Keyset of the asset list: asset tag, then id.</summary>
public sealed record AssetCursor(string AssetTag, string Id);

/// <summary>An asset as returned by create (201) and update (200); the version is also the ETag.</summary>
public sealed record AssetRecord(string Id, string AssetTag, string Name, string Location, string Status, int Version);
