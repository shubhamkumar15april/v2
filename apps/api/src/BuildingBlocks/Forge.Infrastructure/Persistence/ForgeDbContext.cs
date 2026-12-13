using Forge.Infrastructure.Persistence.Records;
using Microsoft.AspNetCore.DataProtection.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// EF Core 10 context over the existing <c>forge</c> schema. Tables created by the baseline SQL are mapped with
/// <c>ExcludeFromMigrations()</c>, so EF never generates DDL for them. Tables introduced by the .NET backend
/// (for example <c>data_protection_keys</c>) are owned by EF migrations. Modules add configurations to this assembly.
/// </summary>
public sealed class ForgeDbContext(DbContextOptions<ForgeDbContext> options) : DbContext(options), IDataProtectionKeyContext
{
    public const string Schema = "forge";

    public DbSet<AuditEventRecord> AuditEvents => Set<AuditEventRecord>();

    /// <summary>ASP.NET Core Data Protection key ring, shared by every api/worker instance.</summary>
    public DbSet<DataProtectionKey> DataProtectionKeys => Set<DataProtectionKey>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.HasDefaultSchema(Schema);
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ForgeDbContext).Assembly);
    }
}
