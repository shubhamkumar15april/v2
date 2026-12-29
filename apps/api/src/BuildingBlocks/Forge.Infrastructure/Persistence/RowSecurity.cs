namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Whether statements name their scope for row-level security. Off until the policies are in the database; switch it on
/// everywhere before the database enforces them. The BFF reads the same setting.
/// </summary>
public sealed record RowSecurity(bool Enabled)
{
    public const string Setting = "FORGE_ROW_SECURITY";

    public static RowSecurity Parse(string? value) => new(string.Equals(value?.Trim(), "on", StringComparison.OrdinalIgnoreCase));
}
