using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Sets a Forge database role password. The statement is built server-side with <c>format('%I', '%L')</c>, so neither
/// the role name nor the password is ever concatenated into SQL by the client.
/// </summary>
public static class RolePasswords
{
    private static readonly HashSet<string> AllowedRoles = new(StringComparer.Ordinal) { "forge_runtime", "forge_jobs", "forge_importer" };

    public static async Task SetAsync(NpgsqlDataSource admin, string role, string password, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(admin);
        if (!AllowedRoles.Contains(role))
        {
            throw new ArgumentOutOfRangeException(nameof(role), role, "Only Forge application roles can be updated.");
        }

        await using var build = admin.CreateCommand("SELECT format('ALTER ROLE %I PASSWORD %L', $1, $2)");
        build.Parameters.Add(new NpgsqlParameter { Value = role });
        build.Parameters.Add(new NpgsqlParameter { Value = password });
        var statement = (string)(await build.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false))!;
#pragma warning disable CA2100 // Quoted by PostgreSQL itself, above.
        await using var alter = admin.CreateCommand(statement);
#pragma warning restore CA2100
        await alter.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }
}
