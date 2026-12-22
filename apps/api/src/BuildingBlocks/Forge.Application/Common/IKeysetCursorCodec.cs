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

    /// <summary>The cursor filter key: JavaScript <c>JSON.stringify([...parts])</c> of the list filters (strings, integers, booleans, nulls), byte-identical to the BFF.</summary>
    string FilterKey(params object?[] parts);

    /// <summary>Builds an escaped ILIKE pattern from a free-text query (<c>ilikePattern()</c>); null for empty input.</summary>
    string? IlikePattern(string? raw);

    /// <summary>
    /// Signs a cursor whose payload is not the standard {branch, filter, after} shape (members.ts carries a
    /// <c>highWater</c> timestamp): base64url of a JSON object of the string <paramref name="fields"/> in order, serialized
    /// like JavaScript <c>JSON.stringify</c>, + "." + HMAC.
    /// </summary>
    string SealRaw(IReadOnlyList<KeyValuePair<string, string>> fields);

    /// <summary>Verifies a cursor from <see cref="SealRaw"/> and returns its JSON text; 400 <c>validation-error</c> when tampered.</summary>
    string OpenRaw(string rawCursor);
}
