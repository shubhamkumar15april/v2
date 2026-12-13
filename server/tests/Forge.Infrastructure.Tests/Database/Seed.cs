namespace Forge.Infrastructure.Tests.Database;

/// <summary>Seeding shortcuts with this suite's defaults (20 minute idle, 10 hour absolute expiry).</summary>
internal static class Seed
{
    public static Task<string> BranchAsync(PostgresFixture db, string name, bool isDefault = true) =>
        db.SeedBranchAsync(name, isDefault);

    public static Task<SeededSession> SessionAsync(
        PostgresFixture db,
        string role = "owner",
        string status = "active",
        bool mustChangePassword = false,
        string idleExpires = "now() + interval '20 minutes'",
        string absoluteExpires = "now() + interval '10 hours'",
        string lastSeen = "now()",
        bool revoked = false,
        string? activeBranch = null,
        params string[] extraBranches) =>
        db.SeedSessionAsync(new SessionSeed
        {
            Role = role,
            Status = status,
            MustChangePassword = mustChangePassword,
            IdleExpiresSql = idleExpires,
            AbsoluteExpiresSql = absoluteExpires,
            LastSeenSql = lastSeen,
            Revoked = revoked,
            ActiveBranch = activeBranch,
            ExtraBranches = extraBranches,
        });
}
