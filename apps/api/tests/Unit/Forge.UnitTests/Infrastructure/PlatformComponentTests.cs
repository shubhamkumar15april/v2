using System.Text.Json.Nodes;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Persistence.Baseline;
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Security.Supabase;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Http;
using NodaTime;
using Npgsql;

namespace Forge.UnitTests.Infrastructure;

public sealed class PlatformComponentTests
{
    [Fact]
    public void Postgres_uri_is_converted_with_tls_and_encoded_credentials()
    {
        var builder = PostgresConnectionString.Parse(
            "postgresql://forge_runtime.ref:p%40ss%2Fw0rd@db.example.com:6543/postgres?sslmode=verify-full&sslrootcert=C%3A%2Fcerts%2Fca.pem&pgbouncer=true");
        builder.Host.Should().Be("db.example.com");
        builder.Port.Should().Be(6543);
        builder.Username.Should().Be("forge_runtime.ref");
        builder.Password.Should().Be("p@ss/w0rd");
        builder.Database.Should().Be("postgres");
        builder.SslMode.Should().Be(SslMode.VerifyFull);
        builder.RootCertificate.Should().Be("C:/certs/ca.pem");
    }

    [Fact]
    public void Migrations_and_jobs_refuse_the_transaction_pooler_and_only_jobs_reset_connections()
    {
        const string pooler = "postgresql://x:y@db.example.com:6543/postgres";
        const string session = "postgresql://x:y@db.example.com:5432/postgres";
        var parse = () => PostgresConnectionString.ParseSession(pooler, "Forge:Database:Jobs");
        parse.Should().Throw<InvalidOperationException>().WithMessage("Forge:Database:Jobs must not use the transaction pooler (port 6543)*");
        PostgresConnectionString.ParseSession(session, "Forge:Database:Jobs").Port.Should().Be(5432);

        static bool NoReset(string connection, bool jobs)
        {
            using var source = ForgeDataSources.Build(connection, new DatabaseOptions(), "test", session: jobs);
            return new NpgsqlConnectionStringBuilder(source.ConnectionString).NoResetOnClose;
        }

        // A request leaves no session state behind, so its connections go back as they are.
        NoReset(pooler, jobs: false).Should().BeTrue();
        NoReset(session, jobs: false).Should().BeTrue();
        NoReset(session, jobs: true).Should().BeFalse();
    }

    [Theory]
    [InlineData("Host=db;Username=x", GssEncryptionMode.Disable)]
    [InlineData("postgresql://x:y@db/forge", GssEncryptionMode.Disable)]
    [InlineData("Host=db;Username=x;Gss Encryption Mode=Require", GssEncryptionMode.Require)]
    public void Gss_encryption_is_disabled_unless_requested(string connection, GssEncryptionMode expected) =>
        PostgresConnectionString.Parse(connection).GssEncryptionMode.Should().Be(expected);

    [Fact]
    public void Keyword_connection_strings_pass_through() =>
        PostgresConnectionString.Parse("Host=localhost;Database=forge;Username=x").Host.Should().Be("localhost");

    [Fact]
    public void Baseline_starts_with_compat_preamble_and_excludes_pg_cron()
    {
        var scripts = BaselineScripts.Load();
        scripts[0].Name.Should().Be("000_vanilla_postgres_compat.sql");
        scripts[1].Name.Should().Be("20261207000100_forge_schema.sql");
        scripts.Select(s => s.Name).Should().NotContain("20261207000700_schedule_jobs.sql");
        scripts.Skip(1).Select(s => s.Name).Should().BeInAscendingOrder(StringComparer.Ordinal);
        scripts.Should().HaveCount(34, "thirty-three Supabase migrations (schedule_jobs excluded) plus the preamble");
        scripts[^1].Name.Should().StartWith(BaselineScripts.NewestVersion);
        scripts[^1].Sql.Should().Contain($"COMMENT ON SCHEMA forge IS 'schema version {BaselineScripts.NewestVersion}'", "GET /health reads it");
    }

    [Fact]
    public void Supabase_cookie_round_trips_single_and_chunked()
    {
        var small = new JsonObject { ["access_token"] = "a", ["refresh_token"] = "r", ["expires_at"] = 1 };
        var writes = SupabaseSessionCookie.Encode(small, "forge_auth", ["forge_auth.0", "forge_auth.1"]);
        writes.Should().ContainSingle(w => w.Name == "forge_auth" && w.Value.StartsWith("base64-", StringComparison.Ordinal));
        writes.Where(w => w.Value.Length == 0).Select(w => w.Name).Should().BeEquivalentTo(["forge_auth.0", "forge_auth.1"]);

        var large = new JsonObject { ["access_token"] = new string('x', 5000), ["user"] = new JsonObject { ["id"] = "u" } };
        var chunked = SupabaseSessionCookie.Encode(large, "forge_auth", ["forge_auth"]);
        var chunks = chunked.Where(w => w.Value.Length > 0).ToList();
        chunks.Select(c => c.Name).Should().Equal("forge_auth.0", "forge_auth.1", "forge_auth.2");
        chunks.Should().OnlyContain(c => c.Value.Length <= SupabaseSessionCookie.MaxChunkSize);
        chunked.Should().Contain(("forge_auth", string.Empty));

        var decoded = SupabaseSessionCookie.Read(chunks.ToDictionary(c => c.Name, c => c.Value), "forge_auth");
        decoded!["access_token"]!.GetValue<string>().Should().HaveLength(5000);
    }

    [Fact]
    public void Undecodable_supabase_cookie_yields_null() =>
        SupabaseSessionCookie.Read(new Dictionary<string, string> { ["forge_auth"] = "base64-%%%" }, "forge_auth").Should().BeNull();

    [Fact]
    public void Burst_throttle_uses_first_request_window_and_retry_after()
    {
        var clock = new FakeClock(Instant.FromUtc(2026, 12, 12, 10, 0));
        var throttle = new BurstThrottle(clock);
        for (var i = 0; i < 3; i++)
        {
            throttle.Hit("k", 3, Duration.FromMinutes(1)).Allowed.Should().BeTrue();
        }

        clock.Advance(Duration.FromSeconds(20.5));
        var blocked = throttle.Hit("k", 3, Duration.FromMinutes(1));
        blocked.Allowed.Should().BeFalse();
        blocked.RetryAfterSeconds.Should().Be(40);

        clock.Advance(Duration.FromSeconds(40));
        throttle.Hit("k", 3, Duration.FromMinutes(1)).Should().Be(new ThrottleDecision(true, 0, 2));
    }

    private static (CsrfProtector Csrf, DefaultHttpContext Context) CsrfSetup(Action<Forge.Infrastructure.Options.ForgeOptions>? configure = null)
    {
        var options = TestOptions.Wrap(TestOptions.Create(configure));
        var csrf = new CsrfProtector(TestOptions.Secret(), new ForgeCookies(options, new TestHostEnvironment()), options);
        var context = new DefaultHttpContext();
        context.Request.Method = "POST";
        context.Request.Scheme = "https";
        context.Request.Host = new HostString("forge.example.com");
        context.Request.Headers.Host = "forge.example.com";
        return (csrf, context);
    }

    [Fact]
    public void Csrf_accepts_typescript_token_and_same_origin()
    {
        var (csrf, context) = CsrfSetup();
        context.Request.Headers.Cookie = $"forge_csrf={ParityVectors.Get("csrf.token").GetString()}";
        context.Request.Headers["X-CSRF-TOKEN"] = ParityVectors.Get("csrf.header").GetString();
        context.Request.Headers.Origin = "https://forge.example.com";
        csrf.Validate(context.Request).Should().Be(ParityVectors.Get("csrf.header").GetString());
    }

    [Theory]
    [InlineData("https://evil.example", null)]
    [InlineData(null, "cross-site")]
    public void Csrf_rejects_foreign_origin_and_cross_site(string? origin, string? fetchSite)
    {
        var (csrf, context) = CsrfSetup();
        context.Request.Headers.Cookie = $"forge_csrf={ParityVectors.Get("csrf.token").GetString()}";
        context.Request.Headers["X-CSRF-TOKEN"] = ParityVectors.Get("csrf.header").GetString();
        if (origin is not null)
        {
            context.Request.Headers.Origin = origin;
        }

        if (fetchSite is not null)
        {
            context.Request.Headers["Sec-Fetch-Site"] = fetchSite;
        }

        FluentActions.Invoking(() => csrf.Validate(context.Request)).Should().Throw<ForgeProblemException>()
            .Which.Code.Should().Be("csrf-validation-failed");
    }

    [Fact]
    public void Csrf_rejects_missing_cookie_and_allows_configured_origins()
    {
        var (csrf, context) = CsrfSetup(o => o.Http.AllowedOrigins.Add("https://admin.example.com/"));
        context.Request.Headers["X-CSRF-TOKEN"] = ParityVectors.Get("csrf.header").GetString();
        FluentActions.Invoking(() => csrf.Validate(context.Request)).Should().Throw<ForgeProblemException>();

        context.Request.Headers.Cookie = $"forge_csrf={ParityVectors.Get("csrf.token").GetString()}";
        context.Request.Headers.Origin = "https://admin.example.com";
        csrf.Validate(context.Request).Should().NotBeNull();
    }

    [Fact]
    public void Csrf_ignores_safe_methods_and_issues_cookie_bound_token()
    {
        var (csrf, context) = CsrfSetup();
        context.Request.Method = "GET";
        csrf.Validate(context.Request).Should().BeNull();

        var token = csrf.Issue(context);
        var setCookie = context.Response.Headers.SetCookie.ToString();
        setCookie.Should().Contain("forge_csrf=").And.Contain("httponly").And.Contain("samesite=lax");
        var raw = setCookie.Split(';')[0]["forge_csrf=".Length..];
        token.Should().Be(TestOptions.Secret().Sign($"csrf:{raw}"));
    }
}
