using Forge.Infrastructure.Crypto;

namespace Forge.Infrastructure.Tests.Database;

/// <summary>Seeds a branch, a user with branch access and a session row (superuser connection).</summary>
internal static class Seed
{
    public sealed record SeededSession(string BranchId, string UserId, string RawToken, string SessionId, Guid AuthSessionId);

    public static async Task<string> BranchAsync(PostgresFixture db, string name, bool isDefault = true)
    {
        var id = $"br_{Guid.NewGuid():N}";
        await db.ExecuteAsync(
            """
            INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
            VALUES (@id,@name,'Asia/Kolkata','INR','IN',4,@def,1,now())
            """,
            ("id", id), ("name", name), ("def", isDefault));
        return id;
    }

    public static async Task<SeededSession> SessionAsync(
        PostgresFixture db,
        string role = "owner",
        string status = "active",
        bool mustChangePassword = false,
        string idleExpires = "now() + interval '20 minutes'",
        string absoluteExpires = "now() + interval '10 hours'",
        string lastSeen = "now()",
        bool revoked = false,
        string? activeBranch = null,
        params string[] extraBranches)
    {
        var branch = await BranchAsync(db, $"Main {Guid.NewGuid():N}");
        var user = $"usr_{Guid.NewGuid():N}";
        await db.ExecuteAsync(
            """
            INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,mfa_enabled,version,created_at)
            VALUES (@id,@email,'Test Owner',@role,@status,@mcp,0,'stamp',false,1,now())
            """,
            ("id", user), ("email", $"{user}@example.com"), ("role", role), ("status", status), ("mcp", mustChangePassword));
        foreach (var b in extraBranches.Prepend(branch))
        {
            await db.ExecuteAsync("INSERT INTO forge.user_branches (user_id,branch_id) VALUES (@u,@b)", ("u", user), ("b", b));
        }

        var token = AppSecret.NewToken();
        var sessionId = AppSecret.Hash(token);
        var authSession = Guid.NewGuid();
        await db.ExecuteAsync(
            $"""
            INSERT INTO forge.sessions (id,user_id,created_at,last_seen_at,idle_expires_at,absolute_expires_at,revoked_at,client_summary,active_branch_id,auth_session_id)
            VALUES (@id,@user,now(),{lastSeen},{idleExpires},{absoluteExpires},{(revoked ? "now()" : "NULL")},'tests',@active,@auth)
            """,
            ("id", sessionId), ("user", user), ("active", activeBranch), ("auth", authSession));
        return new SeededSession(branch, user, token, sessionId, authSession);
    }
}
