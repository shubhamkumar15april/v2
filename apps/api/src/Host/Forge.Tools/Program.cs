using Forge.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

// Operator CLI. Connection: Forge__Database__Migrator (URI or Npgsql keyword format), never the runtime role.
//   forge-tools db migrate   Apply pending EF migrations (baseline first on an empty database).
//   forge-tools db adopt     Mark the baseline as applied on an existing Supabase-managed database.
//   forge-tools db status    List applied and pending migrations.
//   forge-tools db lock      Make the application roles read-only inside PostgreSQL (writes pause; data is frozen).
//   forge-tools db unlock    Lift that lock.
//   forge-tools db capacity  Database size, connections and locked roles.
var configuration = new ConfigurationBuilder()
    .AddEnvironmentVariables()
    .AddCommandLine(args.Skip(2).ToArray())
    .Build();

if (args.Length < 2 || args[0] != "db" || args[1] is not ("migrate" or "adopt" or "status" or "roles" or "lock" or "unlock" or "capacity"))
{
    await Console.Error.WriteLineAsync("Usage: forge-tools db <migrate|adopt|status|roles|lock|unlock|capacity>").ConfigureAwait(false);
    return 2;
}

var connection = configuration["Forge:Database:Migrator"];
if (string.IsNullOrWhiteSpace(connection))
{
    await Console.Error.WriteLineAsync("Forge__Database__Migrator is required.").ConfigureAwait(false);
    return 2;
}

var options = new DbContextOptionsBuilder<ForgeDbContext>();
ForgeDbContextOptions.Configure(options, PostgresConnectionString.ParseSession(connection, "Forge__Database__Migrator").ConnectionString);
await using var db = new ForgeDbContext(options.Options);

switch (args[1])
{
    case "migrate":
        var pending = (await db.Database.GetPendingMigrationsAsync().ConfigureAwait(false)).ToList();
        Console.WriteLine(pending.Count == 0 ? "Database is up to date." : $"Applying: {string.Join(", ", pending)}");
        await db.Database.MigrateAsync().ConfigureAwait(false);
        Console.WriteLine("Migrations applied.");
        return 0;

    case "roles":
        // Sets login passwords from FORGE_RUNTIME_PASSWORD / FORGE_JOBS_PASSWORD / FORGE_IMPORT_ROLE_PASSWORD (≥ 32 chars each).
        var updated = 0;
        foreach (var (role, variable) in new[] { ("forge_runtime", "FORGE_RUNTIME_PASSWORD"), ("forge_jobs", "FORGE_JOBS_PASSWORD"), ("forge_importer", "FORGE_IMPORT_ROLE_PASSWORD") })
        {
            var password = configuration[variable];
            if (string.IsNullOrEmpty(password))
            {
                continue;
            }

            if (password.Length < 32)
            {
                await Console.Error.WriteLineAsync($"{variable} must be at least 32 characters.").ConfigureAwait(false);
                return 2;
            }

            await RolePasswords.SetAsync(db, role, password).ConfigureAwait(false);
            Console.WriteLine($"Password set for {role}.");
            updated++;
        }

        Console.WriteLine(updated == 0 ? "No role passwords supplied; nothing changed." : $"{updated} role password(s) updated.");
        return 0;

    case "lock":
    case "unlock":
        await DatabaseWriteLock.SetAsync(db, args[1] == "lock").ConfigureAwait(false);
        Console.WriteLine(args[1] == "lock"
            ? "Application roles are read-only; their connections were reset. Run 'db unlock' to resume writes."
            : "Write lock lifted; application connections were reset.");
        return 0;

    case "capacity":
        var (bytes, connections, maxConnections) = await DatabaseWriteLock.UsageAsync(db).ConfigureAwait(false);
        var lockedRoles = await DatabaseWriteLock.LockedRolesAsync(db).ConfigureAwait(false);
        Console.WriteLine($"size         {bytes / 1048576.0:0.0} MiB");
        Console.WriteLine($"connections  {connections}/{maxConnections}");
        Console.WriteLine($"locked roles {(lockedRoles.Count == 0 ? "(none)" : string.Join(", ", lockedRoles))}");
        return 0;

    case "adopt":
        var adopted = await BaselineAdoption.AdoptAsync(db).ConfigureAwait(false);
        Console.WriteLine(adopted ? "Baseline marked as applied." : "Baseline already recorded; nothing to do.");
        return 0;

    default:
        foreach (var applied in await db.Database.GetAppliedMigrationsAsync().ConfigureAwait(false))
        {
            Console.WriteLine($"applied  {applied}");
        }

        foreach (var pendingMigration in await db.Database.GetPendingMigrationsAsync().ConfigureAwait(false))
        {
            Console.WriteLine($"pending  {pendingMigration}");
        }

        return 0;
}
