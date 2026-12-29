using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Audit;
using Forge.Infrastructure.Idempotency;
using Forge.Infrastructure.Jobs;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Persistence.Migrations;
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Security.Supabase;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using NodaTime;
using Npgsql;

namespace Forge.IntegrationTests.Database;

[Collection(PostgresCollection.Name)]
public sealed class DatabaseIntegrationTests(PostgresFixture db)
{
    [Fact]
    public async Task Baseline_and_worker_role_migrations_create_the_full_schema()
    {
        (await db.ScalarAsync<long>("SELECT count(*) FROM information_schema.tables WHERE table_schema='forge'"))
            .Should().BeGreaterThan(55);
        (await db.ScalarAsync<long>("SELECT count(*) FROM public.\"__EFMigrationsHistory\"")).Should().Be(3);
        (await db.ScalarAsync<bool>("SELECT EXISTS (SELECT 1 FROM pg_proc WHERE proname='run_maintenance')")).Should().BeTrue();
        (await db.ScalarAsync<bool>("SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='hangfire')")).Should().BeTrue();
        (await db.ScalarAsync<bool>("SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname='pg_cron')")).Should().BeFalse();
    }

    [Fact]
    public async Task Member_index_cleanup_leaves_one_trigram_index_and_a_btree_phone_lookup()
    {
        const string trigramIndexes = """
            SELECT string_agg(indexname, ',' ORDER BY indexname) FROM pg_indexes
            WHERE schemaname='forge' AND tablename='members' AND indexdef ILIKE '%gin_trgm_ops%'
            """;
        (await db.ScalarAsync<string>(trigramIndexes)).Should().Be("IX_members_search_text");

        // Small test tables favour sequential scans; disable them so the planner shows which index it would use.
        await using var connection = new NpgsqlConnection(db.AdminConnection);
        await connection.OpenAsync();
        await using (var off = new NpgsqlCommand("SET enable_seqscan = off", connection))
        {
            await off.ExecuteNonQueryAsync();
        }

        await using var explain = new NpgsqlCommand(
            "EXPLAIN (COSTS OFF) SELECT member_code FROM forge.members WHERE branch_id='br_x' AND phone='+911' AND status<>'anonymized' LIMIT 1",
            connection);
        var plan = new System.Text.StringBuilder();
        await using (var reader = await explain.ExecuteReaderAsync())
        {
            while (await reader.ReadAsync())
            {
                plan.AppendLine(reader.GetString(0));
            }
        }

        plan.ToString().Should().Contain("IX_members_branch_id_phone_lookup", "the duplicate-phone check must use the B-tree, not a trigram scan");
    }

    [Theory]
    [InlineData("UPDATE forge.payments SET amount_minor = 0")]
    [InlineData("DELETE FROM forge.audit_events")]
    [InlineData("UPDATE forge.membership_events SET type = 'x'")]
    [InlineData("INSERT INTO forge.setup_tokens (id) VALUES ('x')")]
    public async Task Runtime_role_keeps_append_only_and_setup_token_restrictions(string sql)
    {
        var act = () => db.ScalarAsync<object>(sql, db.RuntimeConnection);
        (await act.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("42501");
    }

    [Fact]
    public async Task Runtime_role_cannot_reach_auth_schema()
    {
        var act = () => db.ScalarAsync<long>("SELECT count(*) FROM auth.users", db.RuntimeConnection);
        (await act.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("42501");
    }

    private SessionAuthenticator Authenticator(NpgsqlDataSource source)
    {
        var options = TestOptions.Wrap(TestOptions.Create());
        var cookies = new ForgeCookies(options, new TestHostEnvironment());
        var bridge = new SupabaseAuthBridge(new NoHttpClientFactory(), options, cookies, SystemClockAdapter.Instance, NullLogger<SupabaseAuthBridge>.Instance);
        var session = PostgresFixture.SystemSession(source);
        var sql = new SqlExecutor(session);
        var assignments = new RoleAssignments(sql, new SignedOut(), PermissionMode.Off, new OrganizationTables(), session);
        return new SessionAuthenticator(sql, bridge, cookies, options, assignments, PermissionMode.Off, RowSecurity.Parse(Environment.GetEnvironmentVariable(RowSecurity.Setting)));
    }

    private sealed class SignedOut : ICurrentSession
    {
        public AuthenticatedSession? Session => null;

        public string TraceId => string.Empty;
    }

    private static DefaultHttpContext RequestWith(string? token)
    {
        var http = new DefaultHttpContext();
        if (token is not null)
        {
            http.Request.Headers.Cookie = $"forge_session={token}";
        }

        return http;
    }

    [Fact]
    public async Task Session_authenticator_resolves_a_valid_session_with_branch_and_flags()
    {
        var seeded = await Seed.SessionAsync(db, role: "manager", mustChangePassword: true);
        await using var source = db.CreateRuntimeSource();
        var session = await Authenticator(source).AuthenticateAsync(RequestWith(seeded.RawToken), CancellationToken.None);

        session.Should().NotBeNull();
        session!.Id.Should().Be(seeded.SessionId);
        session.UserId.Should().Be(seeded.UserId);
        session.Role.Should().Be("manager");
        session.BranchId.Should().Be(seeded.BranchId);
        session.MustChangePassword.Should().BeTrue();
        session.AuthSessionId.Should().Be(seeded.AuthSessionId);
    }

    [Fact]
    public async Task Active_branch_preference_is_honoured()
    {
        var other = await Seed.BranchAsync(db, $"Second {Guid.NewGuid():N}", isDefault: false);
        var seeded = await Seed.SessionAsync(db, activeBranch: other, extraBranches: other);
        await using var source = db.CreateRuntimeSource();
        var session = await Authenticator(source).AuthenticateAsync(RequestWith(seeded.RawToken), CancellationToken.None);
        session!.BranchId.Should().Be(other);
    }

    [Theory]
    [InlineData("revoked")]
    [InlineData("idle")]
    [InlineData("absolute")]
    [InlineData("disabled")]
    public async Task Invalid_sessions_are_rejected_and_cookie_cleared(string kind)
    {
        var seeded = kind switch
        {
            "revoked" => await Seed.SessionAsync(db, revoked: true),
            "idle" => await Seed.SessionAsync(db, idleExpires: "now() - interval '1 second'"),
            "absolute" => await Seed.SessionAsync(db, absoluteExpires: "now() - interval '1 second'"),
            _ => await Seed.SessionAsync(db, status: "disabled"),
        };
        await using var source = db.CreateRuntimeSource();
        var http = RequestWith(seeded.RawToken);
        (await Authenticator(source).AuthenticateAsync(http, CancellationToken.None)).Should().BeNull();
        http.Response.Headers.SetCookie.ToString().Should().Contain("forge_session=;").And.Contain("max-age=0");
    }

    [Fact]
    public async Task Malformed_cookie_is_ignored_without_touching_the_database()
    {
        await using var source = db.CreateRuntimeSource();
        (await Authenticator(source).AuthenticateAsync(RequestWith("not-a-valid-token"), CancellationToken.None)).Should().BeNull();
    }

    [Fact]
    public async Task Idle_expiry_slides_only_after_60_seconds()
    {
        var fresh = await Seed.SessionAsync(db, idleExpires: "now() + interval '5 minutes'");
        var stale = await Seed.SessionAsync(db, idleExpires: "now() + interval '5 minutes'", lastSeen: "now() - interval '2 minutes'");
        await using var source = db.CreateRuntimeSource();
        var authenticator = Authenticator(source);
        await authenticator.AuthenticateAsync(RequestWith(fresh.RawToken), CancellationToken.None);
        await authenticator.AuthenticateAsync(RequestWith(stale.RawToken), CancellationToken.None);

        const string remaining = "SELECT extract(epoch FROM idle_expires_at - now())::float8 FROM forge.sessions WHERE id=@id";
        (await db.ScalarAsync<double>(remaining, null, ("id", fresh.SessionId))).Should().BeLessThan(301);
        (await db.ScalarAsync<double>(remaining, null, ("id", stale.SessionId))).Should().BeInRange(1790, 1801);
    }

    [Fact]
    public async Task Idempotency_replays_stored_response_and_rejects_changed_payload()
    {
        var seeded = await Seed.SessionAsync(db);
        await using var source = db.CreateRuntimeSource();
        var current = new FakeCurrentSession(FakeCurrentSession.For(seeded.BranchId, seeded.UserId));
        var session = PostgresFixture.SystemSession(source);
        var service = new IdempotencyService(new SqlExecutor(session), new ForgeUnitOfWork(session), current);
        var payload = JsonDocument.Parse("""{"amountMinor":1250,"memberId":"mem_1"}""").RootElement;
        var calls = 0;
        Task<IdempotentResponse> Action(CancellationToken _)
        {
            calls++;
            return Task.FromResult(new IdempotentResponse(201, new { id = "pay_1", amountMinor = 1250 }, "/payments/pay_1"));
        }

        var first = await service.ExecuteAsync("key-1", "POST", "/api/v1/payments", payload, Action);
        var replay = await service.ExecuteAsync("key-1", "POST", "/api/v1/payments", payload, Action);

        first.Status.Should().Be(201);
        calls.Should().Be(1);
        replay.Status.Should().Be(201);
        ((JsonElement)replay.Body!).GetProperty("id").GetString().Should().Be("pay_1");

        var changed = JsonDocument.Parse("""{"amountMinor":999,"memberId":"mem_1"}""").RootElement;
        var conflict = () => service.ExecuteAsync("key-1", "POST", "/api/v1/payments", changed, Action);
        (await conflict.Should().ThrowAsync<ForgeProblemException>()).Which.Should().Match<ForgeProblemException>(p => p.Status == 409 && p.Code == "idempotency-conflict");

        var missing = () => service.ExecuteAsync(null, "POST", "/api/v1/payments", payload, Action);
        (await missing.Should().ThrowAsync<ForgeProblemException>()).Which.Status.Should().Be(400);
    }

    [Fact]
    public async Task A_request_holds_no_connection_between_statements()
    {
        // One connection for both: when a request kept its own, the second one waited until the first had finished.
        await using var source = db.CreateRuntimeSource(poolMax: 1);
        var first = new SqlExecutor(PostgresFixture.SystemSession(source));
        var second = new SqlExecutor(PostgresFixture.SystemSession(source));

        (await first.QuerySingleAsync("SELECT 1", [], row => row.GetInt32(0), CancellationToken.None)).Should().Be(1);
        (await second.QuerySingleAsync("SELECT 2", [], row => row.GetInt32(0), CancellationToken.None)).Should().Be(2);
        await foreach (var row in first.StreamAsync("SELECT generate_series(1,3)", [], row => row.GetInt32(0), CancellationToken.None))
        {
            row.Should().BePositive();
            break;
        }

        (await second.QuerySingleAsync("SELECT 3", [], row => row.GetInt32(0), CancellationToken.None)).Should().Be(3);
    }

    [Fact]
    public async Task A_transaction_keeps_one_connection_its_limits_and_its_savepoints()
    {
        await using var source = db.CreateRuntimeSource(poolMax: 1);
        var session = PostgresFixture.SystemSession(source);
        var sql = new SqlExecutor(session);
        IUnitOfWork unitOfWork = new ForgeUnitOfWork(session);
        Task<string?> SettingAsync(string name) =>
            sql.QuerySingleAsync("SELECT current_setting($1)", [name], row => row.GetString(0), CancellationToken.None);

        var afterFailedPart = await unitOfWork.InTransactionAsync(async ct =>
        {
            (await SettingAsync("lock_timeout")).Should().Be("5s");
            var part = () => unitOfWork.InTransactionAsync<int>(async inner => await sql.ExecuteAsync("SELECT 1/0", [], inner), ct);
            (await part.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("22012");
            return await sql.QuerySingleAsync("SELECT 7", [], row => row.GetInt32(0), ct);
        });

        afterFailedPart.Should().Be(7, "a failed nested part is undone alone");
        (await SettingAsync("lock_timeout")).Should().Be("0", "limits end with the transaction");
    }

    [Fact]
    public async Task A_lost_connection_reports_the_first_error_and_the_next_statement_works()
    {
        await using var source = db.CreateRuntimeSource(poolMax: 1);
        var session = PostgresFixture.SystemSession(source);
        var sql = new SqlExecutor(session);
        IUnitOfWork unitOfWork = new ForgeUnitOfWork(session);

        var lost = () => unitOfWork.InTransactionAsync<int>(async ct => await sql.ExecuteAsync("SELECT pg_terminate_backend(pg_backend_pid())", [], ct));
        (await lost.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("57P01");

        (await sql.QuerySingleAsync("SELECT 1", [], row => row.GetInt32(0), CancellationToken.None)).Should().Be(1);
    }

    [Fact]
    public async Task Audit_rows_are_written_in_the_surrounding_transaction()
    {
        var seeded = await Seed.SessionAsync(db);
        await using var source = db.CreateRuntimeSource();
        var current = new FakeCurrentSession(FakeCurrentSession.For(seeded.BranchId, seeded.UserId), traceId: $"trace-{Guid.NewGuid():N}");
        var session = PostgresFixture.SystemSession(source);
        var sql = new SqlExecutor(session);
        var writer = new AuditWriter(
            sql, current, SystemClockAdapter.Instance, new ClientAddressResolver(Options.Create(new ForgeOptions())), new HttpContextAccessor(),
            new AccountNotices(sql, new DatabaseSchema(sql, new KnownColumns())));
        IUnitOfWork unitOfWork = new ForgeUnitOfWork(session);

        var rollback = () => unitOfWork.InTransactionAsync<int>(async ct =>
        {
            await writer.WriteAsync("test.rolled_back", "test", "x", cancellationToken: ct);
            throw new InvalidOperationException("boom");
        });
        await rollback.Should().ThrowAsync<InvalidOperationException>();

        await unitOfWork.InTransactionAsync(async ct =>
        {
            await writer.WriteAsync("test.committed", "test", "x", new Dictionary<string, object?> { ["n"] = 1 }, cancellationToken: ct);
            return true;
        });

        (await db.ScalarAsync<long>("SELECT count(*) FROM forge.audit_events WHERE request_id=@t", null, ("t", current.TraceId))).Should().Be(1);
        (await db.ScalarAsync<string>("SELECT metadata::text FROM forge.audit_events WHERE request_id=@t", null, ("t", current.TraceId)))
            .Should().Be("{\"n\": 1}");
    }

    [Fact]
    public async Task Baseline_adoption_marks_existing_schema_once()
    {
        var database = $"adopt_{Guid.NewGuid():N}";
        await db.ExecuteAsync($"CREATE DATABASE {database}");
        var target = new NpgsqlConnectionStringBuilder(db.AdminConnection) { Database = database }.ConnectionString;
        await using (var connection = new NpgsqlConnection(target))
        {
            await connection.OpenAsync();
            await using var command = new NpgsqlCommand("CREATE SCHEMA forge", connection);
            await command.ExecuteNonQueryAsync();
        }

        await using var admin = NpgsqlDataSource.Create(target);
        (await DatabaseMigrations.PendingAsync(admin)).Should().Equal(DatabaseMigrations.All);
        (await DatabaseMigrations.AdoptBaselineAsync(admin)).Should().BeTrue();
        (await DatabaseMigrations.AdoptBaselineAsync(admin)).Should().BeFalse();
        (await DatabaseMigrations.AppliedAsync(admin)).Should().Equal(DatabaseMigrations.Baseline);
    }
}

/// <summary>NodaTime system clock for integration tests.</summary>
internal static class SystemClockAdapter
{
    public static IClock Instance => NodaTime.SystemClock.Instance;
}
