using Forge.IntegrationTests.Database;
using Forge.SharedKernel.Common;
using Microsoft.Extensions.DependencyInjection;
using NodaTime;
using Npgsql;

namespace Forge.IntegrationTests.Plpgsql;

/// <summary>
/// A PostgreSQL 17 database of its own for the PL/pgSQL parity tests (ADR 0004): the C# side commits, and the lifecycle
/// and maintenance steps touch every branch, so these tests must not share a database with the HTTP tests.
/// </summary>
public sealed class ParityDatabase : ForgeTestDatabase;

[CollectionDefinition(Name)]
public sealed class ParityCollection : ICollectionFixture<ParityDatabase>
{
    public const string Name = "plpgsql-parity";
}

/// <summary>
/// Runs a SQL function inside a transaction that is rolled back, then the C# replacement on the same rows, and
/// compares a snapshot of what each left behind. Snapshots exclude generated ids and timestamps.
/// </summary>
public abstract class ParityHarness(ForgeTestDatabase database) : IAsyncLifetime
{
    protected const string Zone = "Asia/Kolkata";

    private ForgeApiFactory _factory = null!;

    protected ForgeTestDatabase Database { get; } = database;

    /// <summary>The branch's local today, as both the SQL functions and the C# services see it.</summary>
    protected static string Today => GymCalendar.GymDay(Zone, SystemClock.Instance.GetCurrentInstant());

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(Database.RuntimeConnection);
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        await _factory.DisposeAsync();
        GC.SuppressFinalize(this);
    }

    /// <summary>Resolves a service from a fresh scope of the real API host and runs <paramref name="action"/> with it.</summary>
    protected async Task<TResult> RunCSharpAsync<TService, TResult>(Func<TService, Task<TResult>> action)
        where TService : notnull
    {
        await using var scope = await _factory.Services.CreateSystemScopeAsync();
        return await action(scope.ServiceProvider.GetRequiredService<TService>());
    }

    protected async Task<IReadOnlyList<TService>> AllAsync<TService>(Func<IReadOnlyList<TService>, Task> action)
        where TService : notnull
    {
        await using var scope = await _factory.Services.CreateSystemScopeAsync();
        var services = scope.ServiceProvider.GetServices<TService>().ToList();
        await action(services);
        return services;
    }

    /// <summary>Runs <paramref name="call"/> (as the admin role, like pg_cron) and <paramref name="snapshot"/>, then rolls back.</summary>
    protected async Task<(string? Result, string Snapshot)> RunSqlAsync(string call, string snapshot, params (string Name, object? Value)[] parameters)
    {
        await using var connection = new NpgsqlConnection(Database.AdminConnection);
        await connection.OpenAsync();
        await using var transaction = await connection.BeginTransactionAsync();
        string? result;
        await using (var command = Command(call, connection, transaction, parameters))
        {
            var value = await command.ExecuteScalarAsync();
            result = value is null or DBNull ? null : value.ToString();
        }

        string state;
        await using (var command = Command(snapshot, connection, transaction, parameters))
        {
            state = (string)(await command.ExecuteScalarAsync())!;
        }

        await transaction.RollbackAsync();
        return (result, state);
    }

    private static NpgsqlCommand Command(string sql, NpgsqlConnection connection, NpgsqlTransaction transaction, (string Name, object? Value)[] parameters)
    {
        var command = new NpgsqlCommand(sql, connection, transaction);
        foreach (var (name, value) in parameters)
        {
            command.Parameters.AddWithValue(name, value ?? DBNull.Value);
        }

        return command;
    }

    protected async Task<string> SnapshotAsync(string snapshot, params (string Name, object? Value)[] parameters) =>
        (await Database.ScalarAsync<string>(snapshot, null, parameters))!;

    protected Task ExecAsync(string sql, params (string Name, object? Value)[] parameters) => Database.ExecuteAsync(sql, parameters);

    protected static string NewId(string prefix) => $"{prefix}_{Guid.NewGuid():N}";

    protected async Task<string> SeedPlanVersionAsync(string branchId)
    {
        var plan = NewId("pln");
        var version = NewId("plv");
        await ExecAsync(
            "INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES (@p,@b,'Parity','',true,1,now())",
            ("p", plan), ("b", branchId));
        await ExecAsync(
            """
            INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
            VALUES (@v,@p,1,30,1000,'INR',true,60,'2020-01-01',now())
            """,
            ("v", version), ("p", plan));
        return version;
    }

    protected async Task<string> SeedMemberAsync(string branchId, string status = "active", string? phone = null, string? legacy = null)
    {
        var id = NewId("mem");
        await ExecAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,legacy_reference,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Parity','Member',@phone,@legacy,false,@status,1,now())
            """,
            ("m", id), ("b", branchId), ("code", "P" + Guid.NewGuid().ToString("N")[..10]), ("phone", phone), ("legacy", legacy), ("status", status));
        return id;
    }

    /// <summary>A membership whose dates are offsets in days from <see cref="Today"/>.</summary>
    protected async Task<string> SeedMembershipAsync(
        SeededSession owner, string version, string memberId, int start, int end, string status, int? cancelEffective = null)
    {
        var id = NewId("ms");
        await ExecAsync(
            """
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,cancel_effective_date,price_minor,currency,created_by,created_at)
            VALUES (@s,@b,@m,@v,@today::date + @start::int,@today::date + @end::int,@status,@today::date + @cancel::int,1000,'INR',@u,now())
            """,
            ("s", id), ("b", owner.BranchId), ("m", memberId), ("v", version), ("today", Today), ("start", start), ("end", end),
            ("status", status), ("cancel", cancelEffective), ("u", owner.UserId));
        return id;
    }

    protected async Task<string> SeedFreezeAsync(SeededSession owner, string membershipId, int start, int plannedResume, int remainingDays, string status)
    {
        var id = NewId("frz");
        await ExecAsync(
            """
            INSERT INTO forge.freezes (id,branch_id,membership_id,start_date,planned_resume_date,remaining_days,status,reason,created_by,created_at)
            VALUES (@f,@b,@s,@today::date + @start::int,@today::date + @resume::int,@remaining,@status,'parity',@u,now())
            """,
            ("f", id), ("b", owner.BranchId), ("s", membershipId), ("today", Today), ("start", start), ("resume", plannedResume),
            ("remaining", remainingDays), ("status", status), ("u", owner.UserId));
        return id;
    }

    /// <summary>A class starting <paramref name="startDays"/> days from today at 10:00 branch time, with one booking for the member.</summary>
    protected async Task<string> SeedBookingAsync(SeededSession owner, string memberId, int startDays, string status = "booked")
    {
        var classId = NewId("cls");
        await ExecAsync(
            """
            INSERT INTO forge.classes (id,branch_id,name,starts_at,ends_at,capacity,status,version,created_by,created_at)
            VALUES (@c,@b,'Parity class',((@today::date + @days::int) + time '10:00') AT TIME ZONE @zone,
              ((@today::date + @days::int) + time '11:00') AT TIME ZONE @zone,10,'scheduled',1,@u,now())
            """,
            ("c", classId), ("b", owner.BranchId), ("today", Today), ("days", startDays), ("zone", Zone), ("u", owner.UserId));
        var booking = NewId("bkg");
        await ExecAsync(
            "INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at) VALUES (@k,@b,@c,@m,@s,false,@u,now())",
            ("k", booking), ("b", owner.BranchId), ("c", classId), ("m", memberId), ("s", status), ("u", owner.UserId));
        return booking;
    }

    /// <summary>Everything the membership functions change in one branch, without generated ids or timestamps.</summary>
    protected const string MembershipSnapshot = """
        SELECT jsonb_build_object(
          'memberships', (SELECT coalesce(jsonb_agg(jsonb_build_array(id,status,start_date,end_date,cancel_effective_date) ORDER BY id),'[]')
            FROM forge.memberships WHERE branch_id=@b),
          'freezes', (SELECT coalesce(jsonb_agg(jsonb_build_array(id,membership_id,status,remaining_days,resumed_on,new_end_date) ORDER BY id),'[]')
            FROM forge.freezes WHERE branch_id=@b),
          'bookings', (SELECT coalesce(jsonb_agg(jsonb_build_array(id,status,cancelled_at IS NOT NULL) ORDER BY id),'[]')
            FROM forge.bookings WHERE branch_id=@b),
          'events', (SELECT coalesce(jsonb_agg(jsonb_build_array(membership_id,event_key,type,occurred_on,actor_user_id,payload) ORDER BY event_key),'[]')
            FROM forge.membership_events WHERE branch_id=@b),
          'runs', (SELECT coalesce(jsonb_agg(jsonb_build_array(job_type,status,effective_from_gym_day,effective_through_gym_day,processed_count,failed_count,safe_error_summary) ORDER BY job_type),'[]')
            FROM forge.job_runs WHERE branch_id=@b),
          'checkpoints', (SELECT coalesce(jsonb_agg(jsonb_build_array(job_type,effective_through_gym_day) ORDER BY job_type),'[]')
            FROM forge.job_checkpoints WHERE branch_id=@b)
        )::text
        """;
}
