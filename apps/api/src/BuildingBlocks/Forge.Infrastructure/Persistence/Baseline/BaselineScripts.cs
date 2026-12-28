using System.Reflection;

namespace Forge.Infrastructure.Persistence.Baseline;

/// <summary>
/// The baseline schema: the compatibility preamble followed by every script in <c>infra/supabase/migrations</c>
/// (embedded at build time, ordered by timestamped file name).
/// The pg_cron schedule is excluded because Forge.Worker (Hangfire) runs maintenance, in C# since ADR 0004.
/// </summary>
public static class BaselineScripts
{
    private const string SupportPrefix = "Forge.BaselineSupport.";
    private const string ScriptPrefix = "Forge.Baseline.";

    /// <summary>Scripts intentionally not applied by the baseline.</summary>
    public static readonly IReadOnlySet<string> Excluded = new HashSet<string>(StringComparer.Ordinal)
    {
        "20261207000700_schedule_jobs.sql",
    };

    /// <summary>Timestamp of the newest migration in this build; that migration writes it on the schema.</summary>
    public static string NewestVersion { get; } = typeof(BaselineScripts).Assembly.GetManifestResourceNames()
        .Where(n => n.StartsWith(ScriptPrefix, StringComparison.Ordinal))
        .Select(n => n[ScriptPrefix.Length..].Split('_')[0])
        .Max(StringComparer.Ordinal)!;

    public static IReadOnlyList<(string Name, string Sql)> Load()
    {
        var assembly = typeof(BaselineScripts).Assembly;
        var names = assembly.GetManifestResourceNames();
        var support = names.Where(n => n.StartsWith(SupportPrefix, StringComparison.Ordinal))
            .Order(StringComparer.Ordinal)
            .Select(n => (Name: n[SupportPrefix.Length..], Sql: Read(assembly, n)));
        var scripts = names.Where(n => n.StartsWith(ScriptPrefix, StringComparison.Ordinal))
            .Select(n => (Resource: n, Name: n[ScriptPrefix.Length..]))
            .Where(x => !Excluded.Contains(x.Name))
            .OrderBy(x => x.Name, StringComparer.Ordinal)
            .Select(x => (x.Name, Sql: Read(assembly, x.Resource)));
        var result = support.Concat(scripts).ToList();
        if (result.Count < 2)
        {
            throw new InvalidOperationException("Baseline SQL resources are missing from Forge.Infrastructure.");
        }

        return result;
    }

    private static string Read(Assembly assembly, string resource)
    {
        using var stream = assembly.GetManifestResourceStream(resource)
            ?? throw new InvalidOperationException($"Missing embedded resource {resource}.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }
}
