using System.Text.RegularExpressions;

namespace Forge.SharedKernel.Identifiers;

/// <summary>
/// Prefixed identifiers (<c>{prefix}_{32 lowercase hex}</c>), identical to <c>id()</c> in platform/crypto.ts.
/// </summary>
public static partial class ForgeId
{
    public static string New(string prefix)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(prefix);
        return $"{prefix}_{Guid.NewGuid():N}";
    }

    /// <summary>True when <paramref name="value"/> has the exact shape produced by <see cref="New"/> for <paramref name="prefix"/>.</summary>
    public static bool IsValid(string? value, string prefix) =>
        value is not null
        && value.Length == prefix.Length + 33
        && value.StartsWith(prefix + "_", StringComparison.Ordinal)
        && HexSuffix().IsMatch(value.AsSpan(prefix.Length + 1));

    [GeneratedRegex("^[a-f0-9]{32}$", RegexOptions.CultureInvariant)]
    private static partial Regex HexSuffix();
}
