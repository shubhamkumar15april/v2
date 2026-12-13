using Microsoft.EntityFrameworkCore;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Sets a Forge database role password. The statement is built server-side with <c>format('%I', '%L')</c>, so neither
/// the role name nor the password is ever concatenated into SQL by the client.
/// </summary>
public static class RolePasswords
{
    private static readonly HashSet<string> AllowedRoles = new(StringComparer.Ordinal) { "forge_runtime", "forge_jobs", "forge_importer" };

    public static async Task SetAsync(ForgeDbContext db, string role, string password, CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(db);
        if (!AllowedRoles.Contains(role))
        {
            throw new ArgumentOutOfRangeException(nameof(role), role, "Only Forge application roles can be updated.");
        }

        var statement = await db.Database
            .SqlQuery<string>($"SELECT format('ALTER ROLE %I PASSWORD %L', {role}, {password}) AS \"Value\"")
            .SingleAsync(cancellationToken).ConfigureAwait(false);
        await db.Database.ExecuteSqlRawAsync(statement, cancellationToken).ConfigureAwait(false);
    }
}
