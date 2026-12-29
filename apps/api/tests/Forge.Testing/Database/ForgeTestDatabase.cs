using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Persistence.Migrations;
using Npgsql;
using Testcontainers.PostgreSql;

namespace Forge.Testing.Database;

/// <summary>
/// PostgreSQL 17 container migrated with the real migrations (baseline SQL + the tables .NET owns), with known passwords for
/// the restricted <c>forge_runtime</c> and <c>forge_jobs</c> roles. Shared by the Infrastructure, Api and Worker suites.
/// </summary>
public class ForgeTestDatabase : IAsyncLifetime
{
    public const string RuntimePassword = "runtime-test-password-0123456789abcdef";
    public const string JobsPassword = "jobs-test-password-0123456789abcdef";

    private readonly PostgreSqlContainer _container = new PostgreSqlBuilder("postgres:17-alpine")
        .WithDatabase("forge")
        .WithUsername("postgres")
        .WithPassword("postgres")
        .Build();

    /// <summary>Superuser connection, for migrations and seeding.</summary>
    public string AdminConnection { get; private set; } = string.Empty;

    public string RuntimeConnection => WithUser("forge_runtime", RuntimePassword);

    public string JobsConnection => WithUser("forge_jobs", JobsPassword);

    public async ValueTask InitializeAsync()
    {
        await _container.StartAsync();
        AdminConnection = _container.GetConnectionString();
        await using var admin = NpgsqlDataSource.Create(AdminConnection);
        await DatabaseMigrations.MigrateAsync(admin);
        await RolePasswords.SetAsync(admin, "forge_runtime", RuntimePassword);
        await RolePasswords.SetAsync(admin, "forge_jobs", JobsPassword);
        if (RowSecurity.Parse(Environment.GetEnvironmentVariable(RowSecurity.Setting)).Enabled)
        {
            await EnableRowSecurityAsync();
        }
    }

    /// <summary>What the operator runs last (infra/supabase/pending).</summary>
    public async Task EnableRowSecurityAsync()
    {
        for (var folder = new DirectoryInfo(AppContext.BaseDirectory); folder is not null; folder = folder.Parent)
        {
            var script = Path.Combine(folder.FullName, "infra", "supabase", "pending", "enable_row_level_security.sql");
            if (File.Exists(script))
            {
                await ExecuteAsync(await File.ReadAllTextAsync(script));
                return;
            }
        }

        throw new FileNotFoundException("enable_row_level_security.sql was not found above the test folder.");
    }

    public async ValueTask DisposeAsync()
    {
        await _container.DisposeAsync();
        GC.SuppressFinalize(this);
    }

    public async Task ExecuteAsync(string sql, params (string Name, object? Value)[] parameters)
    {
        await using var connection = new NpgsqlConnection(AdminConnection);
        await connection.OpenAsync();
        await using var command = Command(sql, connection, parameters);
        await command.ExecuteNonQueryAsync();
    }

    public async Task<T?> ScalarAsync<T>(string sql, string? connectionString = null, params (string Name, object? Value)[] parameters)
    {
        await using var connection = new NpgsqlConnection(connectionString ?? AdminConnection);
        await connection.OpenAsync();
        await using var command = Command(sql, connection, parameters);
        var result = await command.ExecuteScalarAsync();
        return result is null or DBNull ? default : (T)result;
    }

    /// <summary>Creates a branch, a user with access to it (plus <see cref="SessionSeed.ExtraBranches"/>) and a live session row.</summary>
    public async Task<SeededSession> SeedSessionAsync(SessionSeed? seed = null)
    {
        seed ??= new SessionSeed();
        var branch = await SeedBranchAsync($"Main {Guid.NewGuid():N}", timeZone: seed.TimeZone);
        var user = $"usr_{Guid.NewGuid():N}";
        await ExecuteAsync(
            """
            INSERT INTO auth.users (id,email) SELECT @auth::uuid,@email WHERE @auth::uuid IS NOT NULL ON CONFLICT (id) DO NOTHING;
            INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,mfa_enabled,version,created_at,auth_user_id)
            VALUES (@u,@email,'Test User',@role,@status,@mcp,0,'stamp',false,1,now(),@auth::uuid);
            """,
            ("u", user), ("email", $"{user}@example.com"), ("role", seed.Role), ("status", seed.Status),
            ("mcp", seed.MustChangePassword), ("auth", seed.AuthUserId));
        foreach (var b in seed.ExtraBranches.Prepend(branch))
        {
            await ExecuteAsync("INSERT INTO forge.user_branches (user_id,branch_id) VALUES (@u,@b)", ("u", user), ("b", b));
        }

        await ExecuteAsync("INSERT INTO forge.organization_memberships (organization_id,user_id) SELECT 'org_main',@u ON CONFLICT DO NOTHING", ("u", user));

        var token = AppSecret.NewToken();
        var sessionId = AppSecret.Hash(token);
        var authSession = seed.AuthSessionId ?? Guid.NewGuid();
        await ExecuteAsync(
            $"""
            INSERT INTO forge.sessions (id,user_id,created_at,last_seen_at,idle_expires_at,absolute_expires_at,revoked_at,client_summary,active_branch_id,auth_session_id)
            VALUES (@id,@user,now(),{seed.LastSeenSql},{seed.IdleExpiresSql},{seed.AbsoluteExpiresSql},{(seed.Revoked ? "now()" : "NULL")},'tests',@active,@auth)
            """,
            ("id", sessionId), ("user", user), ("active", seed.ActiveBranch), ("auth", authSession));
        return new SeededSession(branch, user, token, sessionId, authSession);
    }

    public async Task<string> SeedBranchAsync(string name, bool isDefault = true, string timeZone = "Asia/Kolkata")
    {
        var id = $"br_{Guid.NewGuid():N}";
        await ExecuteAsync(
            """
            INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
            VALUES (@id,@name,@tz,'INR','IN',4,@def,1,now())
            """,
            ("id", id), ("name", name), ("tz", timeZone), ("def", isDefault));
        return id;
    }

    private string WithUser(string user, string password) =>
        new NpgsqlConnectionStringBuilder(AdminConnection) { Username = user, Password = password, Timeout = 60 }.ConnectionString;

    private static NpgsqlCommand Command(string sql, NpgsqlConnection connection, (string Name, object? Value)[] parameters)
    {
        var command = new NpgsqlCommand(sql, connection);
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        }

        return command;
    }
}

/// <summary>Options for <see cref="ForgeTestDatabase.SeedSessionAsync"/>; the SQL-expression properties are trusted test literals.</summary>
public sealed record SessionSeed
{
    public string Role { get; init; } = "owner";

    public string Status { get; init; } = "active";

    public bool MustChangePassword { get; init; }

    public Guid? AuthUserId { get; init; }

    public Guid? AuthSessionId { get; init; }

    public string TimeZone { get; init; } = "Asia/Kolkata";

    public string LastSeenSql { get; init; } = "now()";

    public string IdleExpiresSql { get; init; } = "now() + interval '30 minutes'";

    public string AbsoluteExpiresSql { get; init; } = "now() + interval '12 hours'";

    public bool Revoked { get; init; }

    public string? ActiveBranch { get; init; }

    public IReadOnlyList<string> ExtraBranches { get; init; } = [];
}

/// <summary>A seeded session: <see cref="RawToken"/> is the <c>forge_session</c> cookie value.</summary>
public sealed record SeededSession(string BranchId, string UserId, string RawToken, string SessionId, Guid AuthSessionId);
