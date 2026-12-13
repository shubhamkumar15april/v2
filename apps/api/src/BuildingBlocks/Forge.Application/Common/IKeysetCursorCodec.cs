namespace Forge.Application.Common;

/// <summary>
/// Signed, branch- and filter-bound keyset cursors (port of api/pagination.ts).
/// Cursors are byte-compatible with the TypeScript BFF so pages can continue across backends.
/// </summary>
public interface IKeysetCursorCodec
{
    /// <summary>Decodes <c>?cursor=</c>; returns null when absent and throws 400 <c>validation-error</c> when tampered or mismatched.</summary>
    TAfter? Decode<TAfter>(string? rawCursor, string filter)
        where TAfter : class;

    /// <summary>Trims the look-ahead row and produces the next cursor (null on the last page).</summary>
    KeysetPage<TRow> Finalize<TRow, TAfter>(List<TRow> rows, int pageSize, string filter, Func<TRow, TAfter> toCursor)
        where TAfter : class;

    /// <summary>Builds an escaped ILIKE pattern from a free-text query (<c>ilikePattern()</c>); null for empty input.</summary>
    string? IlikePattern(string? raw);
}
