namespace Forge.Application.Common;

/// <summary>Keyset page response shape <c>{ items, nextCursor }</c> (finalizeKeysetPage in api/pagination.ts).</summary>
public sealed record KeysetPage<T>(IReadOnlyList<T> Items, string? NextCursor);
