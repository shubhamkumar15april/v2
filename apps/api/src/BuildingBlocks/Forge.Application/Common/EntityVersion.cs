using System.Globalization;
using Forge.SharedKernel.Problems;

namespace Forge.Application.Common;

/// <summary>Optimistic concurrency for mutable records: ETag <c>"version"</c> and <c>If-Match</c> (api/context.ts).</summary>
public static class EntityVersion
{
    /// <summary>The ETag header value for a record version.</summary>
    public static string Tag(int version) => string.Create(CultureInfo.InvariantCulture, $"\"{version}\"");

    /// <summary>
    /// <c>matchVersion()</c>: 428 when <c>If-Match</c> is missing, 412 unless it names <paramref name="version"/>
    /// (strong or weak, quoted or bare).
    /// </summary>
    public static void Match(string? ifMatch, int version)
    {
        var value = ifMatch?.Trim();
        if (string.IsNullOrEmpty(value))
        {
            throw new ForgeProblemException(428, ProblemCodes.PreconditionRequired, "If-Match header is required.");
        }

        var tag = value.StartsWith("W/", StringComparison.Ordinal) ? value[2..] : value;
        var expected = version.ToString(CultureInfo.InvariantCulture);
        if (tag != expected && tag != $"\"{expected}\"")
        {
            throw new ForgeProblemException(412, ProblemCodes.PreconditionFailed, "Resource version does not match If-Match header.");
        }
    }
}
