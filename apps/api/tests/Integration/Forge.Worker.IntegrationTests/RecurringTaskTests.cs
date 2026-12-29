using Forge.Application.Abstractions;
using Forge.Infrastructure.Jobs;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Forge.Worker.IntegrationTests;

/// <summary>
/// Module recurring tasks in the real worker host as forge_jobs: scheduling from configuration, reminder dispatch
/// across branches (messaging relay faked, no network) and auth-erasure retries (identity service faked).
/// </summary>
public sealed class RecurringTaskTests : IAsyncLifetime
{
    private const string AppSecretValue = "q5h2k9cX1wQe7m0Yb3Zt8LrNfVu4jSaPdGo6iHlKyEw";

    private readonly ForgeTestDatabase _db = new();
    private readonly FakeRelay _relay = new();
    private readonly FakeEraser _eraser = new();
    private readonly FakeDoor _door = new();
    private readonly FakeRefunds _refunds = new();

    private WebApplicationFactory<Program> _worker = null!;

    public async ValueTask InitializeAsync()
    {
        await _db.InitializeAsync();
        _worker = new WebApplicationFactory<Program>().WithWebHostBuilder(builder =>
        {
            builder.UseEnvironment("Testing");
            builder.UseSetting("Forge:AppSecret", AppSecretValue);
            builder.UseSetting("Forge:Database:Runtime", _db.RuntimeConnection);
            builder.UseSetting("Forge:Database:Jobs", _db.JobsConnection);
            builder.UseSetting("Forge:Supabase:RequireAuthBinding", "false");
            builder.UseSetting("Forge:Jobs:Recurring:forge-reminder-dispatch:Enabled", "true");
            builder.UseSetting("Forge:Jobs:Recurring:forge-auth-erasure:Enabled", "false");
            builder.UseSetting("FORGE_PERMISSIONS", "all");
            builder.UseSetting("Serilog:MinimumLevel:Default", "Warning");
            builder.ConfigureTestServices(services =>
            {
                services.AddSingleton<IProviderConnectivity>(_relay);
                services.AddScoped<IAuthIdentityEraser>(_ => _eraser);
                services.AddSingleton<IBiometricGateway>(_door);
                services.AddSingleton<IPaymentGateway>(_refunds);
            });
        });
    }

    public async ValueTask DisposeAsync()
    {
        await _worker.DisposeAsync();
        await _db.DisposeAsync();
    }

    private async Task RunAsync(string taskId)
    {
        await using var scope = _worker.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<RecurringTaskJob>().RunAsync(taskId, CancellationToken.None);
    }

    private async Task<string> SeedMemberAsync(string branchId)
    {
        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Job','Member','+919876543210',true,'active',1,now())
            """,
            ("m", memberId), ("b", branchId), ("code", "J" + Random.Shared.Next(100000, 999999)));
        return memberId;
    }

    private Task SeedMessagingAsync(string branchId, bool enabled, string userId) =>
        _db.ExecuteAsync(
            """
            INSERT INTO forge.provider_connectors (branch_id,category,provider,endpoint_url,secret_ciphertext,secret_mask,enabled,updated_by,updated_at,created_at)
            VALUES (@b,'messaging','webhook','https://relay.example.test/send','cipher','****',@e,@u,now(),now())
            """,
            ("b", branchId), ("e", enabled), ("u", userId));

    private Task SeedDoorAsync(SeededSession owner, string url, bool enabled) =>
        _db.ExecuteAsync(
            """
            INSERT INTO forge.biometric_connectors (branch_id,base_url,api_key_ciphertext,api_key_mask,enabled,updated_by,updated_at,created_at)
            VALUES (@b,@url,'cipher','****',@e,@u,now(),now())
            """,
            ("b", owner.BranchId), ("url", url), ("e", enabled), ("u", owner.UserId));

    private Task SeedReminderAsync(string id, string branchId, string memberId, string recipient, string userId, int attempts = 0, int maxAttempts = 4) =>
        _db.ExecuteAsync(
            """
            INSERT INTO forge.reminder_jobs (id,branch_id,member_id,channel,template_key,recipient,payload_json,attempt_count,max_attempts,next_attempt_at,created_by,created_at)
            VALUES (@id,@b,@m,'sms','renewal_due',@r,'{"z":1,"a":2}'::jsonb,@n,@max,now() - interval '1 minute',@u,now())
            """,
            ("id", id), ("b", branchId), ("m", memberId), ("r", recipient), ("n", attempts), ("max", maxAttempts), ("u", userId));

    [Fact]
    public async Task Job_health_reads_as_forge_jobs()
    {
        var branch = await _db.SeedBranchAsync($"Late {Guid.NewGuid():N}");
        await _db.ExecuteAsync("UPDATE forge.branches SET created_at=now()-interval '3 days' WHERE id=@b", ("b", branch));
        await using var scope = _worker.Services.CreateAsyncScope();
        var task = scope.ServiceProvider.GetServices<Forge.Application.Jobs.IRecurringTask>().Single(t => t.Id == "forge-job-health");
        (await task.RunAsync(CancellationToken.None)).Should().Be(2, "neither daily job of the new branch has ever finished");
    }

    [Fact]
    public async Task Enabled_tasks_are_scheduled_and_disabled_ones_are_not()
    {
        using var client = _worker.CreateClient();
        (await client.GetAsync("/healthz")).IsSuccessStatusCode.Should().BeTrue();

        (await _db.ScalarAsync<string>("SELECT value FROM hangfire.hash WHERE key='recurring-job:forge-reminder-dispatch' AND field='Cron'"))
            .Should().Be("*/5 * * * *");
        (await _db.ScalarAsync<string>("SELECT value FROM hangfire.hash WHERE key='recurring-job:forge-reminder-dispatch' AND field='Job'"))
            .Should().Contain("\"q\":\"integrations\"").And.Contain("RecurringTaskJob");
        (await _db.ScalarAsync<long>("SELECT count(*) FROM hangfire.set WHERE key='recurring-jobs' AND value='forge-auth-erasure'"))
            .Should().Be(0);
    }

    [Fact]
    public async Task Reminder_dispatch_sends_due_jobs_for_configured_branches_only_and_audits_as_system()
    {
        var configured = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        var disabled = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        await SeedMessagingAsync(configured.BranchId, enabled: true, configured.UserId);
        await SeedMessagingAsync(disabled.BranchId, enabled: false, disabled.UserId);
        var member = await SeedMemberAsync(configured.BranchId);
        var other = await SeedMemberAsync(disabled.BranchId);
        var optedOut = await SeedMemberAsync(configured.BranchId);
        await _db.ExecuteAsync(
            "INSERT INTO forge.messaging_consents (branch_id,member_id,sms_opt_in,updated_by,updated_at) VALUES (@b,@m,true,@u,now()), (@b,@o,false,@u,now())",
            ("b", configured.BranchId), ("m", member), ("o", optedOut), ("u", configured.UserId));
        var ok = "rem_" + Guid.NewGuid().ToString("N");
        var retry = "rem_" + Guid.NewGuid().ToString("N");
        var exhausted = "rem_" + Guid.NewGuid().ToString("N");
        var untouched = "rem_" + Guid.NewGuid().ToString("N");
        var withdrawn = "rem_" + Guid.NewGuid().ToString("N");
        await SeedReminderAsync(ok, configured.BranchId, member, "+911111111111", configured.UserId);
        await SeedReminderAsync(retry, configured.BranchId, member, "fail", configured.UserId);
        await SeedReminderAsync(exhausted, configured.BranchId, member, "fail", configured.UserId, attempts: 3, maxAttempts: 4);
        await SeedReminderAsync(untouched, disabled.BranchId, other, "+912222222222", disabled.UserId);
        await SeedReminderAsync(withdrawn, configured.BranchId, optedOut, "+913333333333", configured.UserId);
        var old = "rem_" + Guid.NewGuid().ToString("N");
        await SeedReminderAsync(old, configured.BranchId, member, "+914444444444", configured.UserId);
        await _db.ExecuteAsync("UPDATE forge.reminder_jobs SET created_at=now() - interval '25 hours' WHERE id=@i", ("i", old));

        await RunAsync("forge-reminder-dispatch");

        (await _db.ScalarAsync<string>($"SELECT status || ':' || provider_delivery_id FROM forge.reminder_jobs WHERE id='{ok}'")).Should().Be("sent:dlv_1");
        (await _db.ScalarAsync<string>($"SELECT status || ':' || attempt_count FROM forge.reminder_jobs WHERE id='{retry}'")).Should().Be("retry_scheduled:1");
        (await _db.ScalarAsync<string>($"SELECT status || ':' || attempt_count FROM forge.reminder_jobs WHERE id='{exhausted}'")).Should().Be("failed:4");
        (await _db.ScalarAsync<string>($"SELECT status FROM forge.reminder_jobs WHERE id='{untouched}'")).Should().Be("queued", "the branch's gateway is disabled");
        (await _db.ScalarAsync<string>($"SELECT status FROM forge.reminder_jobs WHERE id='{withdrawn}'")).Should().Be("skipped_opt_out", "the member opted out after it was queued");
        _relay.Bodies.Should().NotContain(b => b.Contains(withdrawn, StringComparison.Ordinal));
        (await _db.ScalarAsync<string>($"SELECT status FROM forge.reminder_jobs WHERE id='{old}'")).Should().Be("queued", "messages older than a day wait for a person");
        _relay.Bodies.Should().Contain(b => b.Contains($"\"jobId\":\"{ok}\"", StringComparison.Ordinal) && b.EndsWith("\"payload\":{\"a\":2,\"z\":1}}", StringComparison.Ordinal));
        (await _db.ScalarAsync<string>(
            $"SELECT actor_role || ':' || entity_id FROM forge.audit_events WHERE action='reminder.batch_dispatched' AND branch_id='{configured.BranchId}'"))
            .Should().Be($"anonymous:{configured.BranchId}");
    }

    [Fact]
    public async Task Reminder_dispatch_stops_at_a_gateway_that_does_not_answer_and_lets_other_branches_send_meanwhile()
    {
        var down = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        var working = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        foreach (var (owner, recipient) in new[] { (down, "down"), (working, "+911111111111") })
        {
            await SeedMessagingAsync(owner.BranchId, enabled: true, owner.UserId);
            var member = await SeedMemberAsync(owner.BranchId);
            await _db.ExecuteAsync(
                "INSERT INTO forge.messaging_consents (branch_id,member_id,sms_opt_in,updated_by,updated_at) VALUES (@b,@m,true,@u,now())",
                ("b", owner.BranchId), ("m", member), ("u", owner.UserId));
            for (var n = 0; n < 4; n++)
            {
                await SeedReminderAsync("rem_" + Guid.NewGuid().ToString("N"), owner.BranchId, member, recipient, owner.UserId);
            }
        }

        // The silent gateway answers nobody until the other branch has sent all of its messages.
        _relay.DownUntilDelivered = 4;
        await RunAsync("forge-reminder-dispatch");

        const string summary = "SELECT string_agg(status || ':' || attempt_count || ':' || (next_attempt_at <= now()), ',' ORDER BY attempt_count DESC) FROM forge.reminder_jobs WHERE branch_id=";
        (await _db.ScalarAsync<string>($"{summary}'{down.BranchId}'"))
            .Should().Be("retry_scheduled:1:false,queued:0:true,queued:0:true,queued:0:true", "the rest is given back untried");
        (await _db.ScalarAsync<long>($"SELECT count(*) FROM forge.reminder_jobs WHERE status='sent' AND branch_id='{working.BranchId}'")).Should().Be(4);
        _relay.Bodies.Count(b => b.Contains("\"recipient\":\"down\"", StringComparison.Ordinal)).Should().Be(1);
        (await _db.ScalarAsync<string>(
            $"SELECT metadata->>'processed' FROM forge.audit_events WHERE action='reminder.batch_dispatched' AND branch_id='{down.BranchId}'")).Should().Be("1");
    }

    [Theory]
    [InlineData("UTC", -1, 1, "sent")]
    [InlineData("UTC", 1, 2, "queued")]
    [InlineData("Asia/Kolkata", -1, 1, "sent")]
    [InlineData("Asia/Kolkata", 1, -1, "queued")]
    [InlineData("Asia/Kolkata", -1, -2, "sent")]
    public async Task Reminder_dispatch_keeps_to_the_branch_sending_hours(string zone, int fromHours, int toHours, string expected)
    {
        var owner = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = zone });
        await SeedMessagingAsync(owner.BranchId, enabled: true, owner.UserId);
        var member = await SeedMemberAsync(owner.BranchId);
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.messaging_consents (branch_id,member_id,sms_opt_in,updated_by,updated_at) VALUES (@b,@m,true,@u,now());
            UPDATE forge.provider_connectors SET config_json=jsonb_build_object(
              'sendFrom',to_char((now() AT TIME ZONE @z) + make_interval(hours => @from),'HH24:MI'),
              'sendTo',to_char((now() AT TIME ZONE @z) + make_interval(hours => @to),'HH24:MI')) WHERE branch_id=@b;
            """,
            ("b", owner.BranchId), ("m", member), ("u", owner.UserId), ("z", zone), ("from", fromHours), ("to", toHours));
        var id = "rem_" + Guid.NewGuid().ToString("N");
        await SeedReminderAsync(id, owner.BranchId, member, "+911111111111", owner.UserId);

        await RunAsync("forge-reminder-dispatch");

        (await _db.ScalarAsync<string>($"SELECT status FROM forge.reminder_jobs WHERE id='{id}'")).Should().Be(expected);
    }

    [Fact]
    public async Task Account_messages_go_out_at_any_hour_for_a_day_and_member_messages_wait_for_the_sending_hours()
    {
        var owner = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        await SeedMessagingAsync(owner.BranchId, enabled: true, owner.UserId);
        var member = await SeedMemberAsync(owner.BranchId);
        var (waits, goes, late) = ("rem_" + Guid.NewGuid().ToString("N"), "rem_" + Guid.NewGuid().ToString("N"), "rem_" + Guid.NewGuid().ToString("N"));
        await SeedReminderAsync(waits, owner.BranchId, member, "+911111111111", owner.UserId);
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.messaging_consents (branch_id,member_id,sms_opt_in,updated_by,updated_at) VALUES (@b,@m,true,@u,now());
            UPDATE forge.provider_connectors SET config_json=jsonb_build_object(
              'sendFrom',to_char((now() AT TIME ZONE 'UTC') + interval '1 hour','HH24:MI'),
              'sendTo',to_char((now() AT TIME ZONE 'UTC') + interval '2 hours','HH24:MI')) WHERE branch_id=@b;
            INSERT INTO forge.reminder_jobs (id,branch_id,user_id,channel,template_key,recipient,payload_json,status,idempotency_key,created_by,created_at)
            SELECT x.id,@b,@u,'email','account_notice','someone@example.test','{"event":"auth.locked"}','queued',x.id,'test',x.at
            FROM (VALUES (@goes,now()),(@late,now()-interval '25 hours')) x(id,at);
            """,
            ("b", owner.BranchId), ("m", member), ("u", owner.UserId), ("goes", goes), ("late", late));

        await RunAsync("forge-reminder-dispatch");

        async Task<string?> StatusAsync(string id) => await _db.ScalarAsync<string>($"SELECT status FROM forge.reminder_jobs WHERE id='{id}'");
        (await StatusAsync(goes)).Should().Be("sent");
        (await StatusAsync(waits)).Should().Be("queued");
        (await StatusAsync(late)).Should().Be("queued", "old news about an account helps nobody");
    }

    [Fact]
    public async Task Expired_roles_end_with_their_sessions()
    {
        var desk = await _db.SeedSessionAsync(new SessionSeed { Role = "reception", TimeZone = "UTC" });
        await _db.ExecuteAsync(
            """
            UPDATE forge.branches SET organization_id='org_main' WHERE id=@b;
            INSERT INTO forge.organization_memberships (organization_id,user_id) VALUES ('org_main',@u) ON CONFLICT DO NOTHING;
            DELETE FROM forge.role_assignments WHERE user_id=@u;
            INSERT INTO forge.role_assignments (id,organization_id,user_id,role_key,branch_id,expires_at)
              VALUES ('ras_'||@u,'org_main',@u,'reception',@b,now()-interval '1 minute');
            """,
            ("b", desk.BranchId), ("u", desk.UserId));

        await RunAsync("forge-expired-roles");

        (await _db.ScalarAsync<long>($"SELECT count(*) FROM forge.role_assignments WHERE user_id='{desk.UserId}' AND revoked_at IS NULL")).Should().Be(0);
        (await _db.ScalarAsync<long>($"SELECT count(*) FROM forge.sessions WHERE user_id='{desk.UserId}' AND revoked_at IS NULL")).Should().Be(0);
        (await _db.ScalarAsync<string>($"SELECT actor_role||':'||branch_id FROM forge.audit_events WHERE action='role.expired' AND entity_id='{desk.UserId}'"))
            .Should().Be($"anonymous:{desk.BranchId}");
    }

    [Fact]
    public async Task Punch_fetch_checks_members_in_once_and_shows_a_failing_gateway_without_stopping_the_others()
    {
        var first = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        var broken = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        var off = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        await SeedDoorAsync(first, "https://door.example.test", enabled: true);
        await SeedDoorAsync(broken, "https://broken.example.test", enabled: true);
        await SeedDoorAsync(off, "https://off.example.test", enabled: false);
        var closed = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        await SeedDoorAsync(closed, "https://closed.example.test", enabled: true);
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
            VALUES (@b,'closure','{"closedAt":"2026-01-01T00:00:00.000Z","reason":"Moved"}'::jsonb,1,@u,now())
            """,
            ("b", closed.BranchId), ("u", closed.UserId));
        var member = await SeedMemberAsync(first.BranchId);
        var plan = "pln_" + Guid.NewGuid().ToString("N");
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES (@p,@b,'Monthly','',true,1,now());
            INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
              VALUES (@p,@p,1,30,1000,'INR',true,20,'2020-01-01',now());
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at,auto_renew)
              VALUES (@p,@b,@m,@p,current_date - 5,current_date + 20,'active',1000,'INR','seed',now(),false);
            INSERT INTO forge.biometric_member_mappings (id,branch_id,member_id,device_serial,external_user_id,sync_status,created_at,updated_at)
              VALUES (@p,@b,@m,'SN1','77','synced',now(),now());
            """,
            ("p", plan), ("b", first.BranchId), ("m", member));
        // Kept to today: yesterday is not asked for in every run.
        var time = new[] { DateTime.UtcNow.AddMinutes(-2), DateTime.UtcNow.Date }.Max().ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture);
        _door.Punches = $$"""[{"DeviceID":"SN1","UserID":"77","PunchTime":"{{time}}"},{"DeviceID":"SN1","UserID":"99","PunchTime":"{{time}}"}]""";

        await RunAsync("forge-punch-fetch");
        await RunAsync("forge-punch-fetch");

        (await _db.ScalarAsync<string>(
            $"SELECT string_agg(member_id || ':' || source || ':' || recorded_by, ',') FROM forge.attendance WHERE branch_id='{first.BranchId}'"))
            .Should().Be($"{member}:biometric:system:door-punches", "the second run finds nothing new");
        (await _db.ScalarAsync<string>(
            $"SELECT string_agg(external_user_id || ':' || ingest_status, ',' ORDER BY external_user_id) FROM forge.biometric_punch_events WHERE branch_id='{first.BranchId}'"))
            .Should().Be("77:admitted,99:unmapped");
        (await _db.ScalarAsync<long>(
            $"SELECT count(*) FROM forge.audit_events WHERE action='biometric.punches_ingested' AND actor_role='anonymous' AND branch_id='{first.BranchId}'"))
            .Should().Be(1, "a run that finds nothing new writes no audit row");
        (await _db.ScalarAsync<bool>($"SELECT last_error IS NULL AND last_tested_at IS NOT NULL FROM forge.biometric_connectors WHERE branch_id='{first.BranchId}'"))
            .Should().BeTrue();
        (await _db.ScalarAsync<string>($"SELECT last_error FROM forge.biometric_connectors WHERE branch_id='{broken.BranchId}'")).Should().Be("Door is offline.");
        _door.Asked.Should().NotContain("https://off.example.test").And.NotContain("https://closed.example.test", "a closed branch takes no check-ins");
    }

    [Fact]
    public async Task Punch_fetch_saves_a_long_list_in_parts()
    {
        var owner = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        await SeedDoorAsync(owner, "https://door.example.test", enabled: true);
        var day = DateTime.UtcNow.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        _door.Punches = "[" + string.Join(',', Enumerable.Range(0, 450).Select(n =>
            $$"""{"DeviceID":"SN1","UserID":"99","PunchTime":"{{day}} 00:{{n / 60:00}}:{{n % 60:00}}"}""")) + "]";

        await RunAsync("forge-punch-fetch");

        (await _db.ScalarAsync<long>($"SELECT count(*) FROM forge.biometric_punch_events WHERE branch_id='{owner.BranchId}'")).Should().Be(450);
        (await _db.ScalarAsync<string>(
            "SELECT string_agg((metadata->>'fetched') || ':' || (metadata->>'inserted'), ',' ORDER BY (metadata->>'fetched')::int DESC, (metadata->>'inserted')::int DESC) "
            + $"FROM forge.audit_events WHERE action='biometric.punches_ingested' AND branch_id='{owner.BranchId}'"))
            .Should().Be("450:200,0:200,0:50", "each part is one transaction with its own audit row");
    }

    [Fact]
    public async Task Door_access_finishes_what_a_save_could_not_and_leaves_an_expired_membership_alone()
    {
        var branch = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        var broken = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        await SeedDoorAsync(branch, "https://door.example.test", enabled: true);
        await SeedDoorAsync(broken, "https://broken.example.test", enabled: true);
        await SeedEnrolledAsync(branch.BranchId, "renewed", "active", endsIn: 20, doorEndsIn: 3);
        await SeedEnrolledAsync(branch.BranchId, "cancelled", "cancelled", endsIn: 20, doorEndsIn: 20);
        await SeedEnrolledAsync(branch.BranchId, "ranout", "expired", endsIn: -2, doorEndsIn: -2);
        await SeedEnrolledAsync(branch.BranchId, "current", "active", endsIn: 20, doorEndsIn: 20);
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.biometric_user_removals (branch_id,device_serial,external_user_id,next_attempt_at,created_at)
            VALUES (@b,'SN1','deleted',now(),now()), (@x,'SN1','gone1',now() - interval '1 minute',now()), (@x,'SN1','gone2',now(),now())
            """,
            ("b", branch.BranchId), ("x", broken.BranchId));

        await RunAsync("forge-door-access");

        var until = DateTime.UtcNow.AddDays(20).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        _door.Changes.Should().BeEquivalentTo(
            ["delete deleted", "delete cancelled", $"add renewed {until}", "delete gone1"], "an offline gateway is asked once per run");
        (await _db.ScalarAsync<string>(
            $"SELECT string_agg(external_user_id || ':' || attempts, ',' ORDER BY external_user_id) FROM forge.biometric_user_removals WHERE branch_id='{broken.BranchId}'"))
            .Should().Be("gone1:1,gone2:0", "a removal waits until the door has confirmed it");
        (await _db.ScalarAsync<string>($"SELECT last_error FROM forge.biometric_connectors WHERE branch_id='{broken.BranchId}'")).Should().Be("Door is offline.");

        _door.Changes.Clear();
        await RunAsync("forge-door-access");
        _door.Changes.Should().Equal(["delete gone2"], "everything else is finished");
    }

    /// <summary>A member with one membership whose device user is synced until another day.</summary>
    private async Task SeedEnrolledAsync(string branchId, string user, string status, int endsIn, int doorEndsIn)
    {
        var member = await SeedMemberAsync(branchId);
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES (@p,@b,@p,'',true,1,now());
            INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
              VALUES (@p,@p,1,30,1000,'INR',true,20,'2020-01-01',now());
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at,auto_renew)
              VALUES (@p,@b,@m,@p,(now() AT TIME ZONE 'UTC')::date - 9,(now() AT TIME ZONE 'UTC')::date + @e,@s,1000,'INR','seed',now(),false);
            INSERT INTO forge.biometric_devices (id,branch_id,serial_number,device_name,last_synced_at,created_at)
              VALUES (@b,@b,'SN1','Door',now(),now()) ON CONFLICT DO NOTHING;
            INSERT INTO forge.biometric_member_mappings
              (id,branch_id,member_id,device_serial,external_user_id,sync_status,access_from,access_to,created_at,updated_at)
              VALUES (@p,@b,@m,'SN1',@u,'synced',((now() AT TIME ZONE 'UTC')::date - 9)::timestamp AT TIME ZONE 'UTC',
                ((now() AT TIME ZONE 'UTC')::date + @d + time '23:59:59') AT TIME ZONE 'UTC',now(),now());
            """,
            ("p", "pln_" + Guid.NewGuid().ToString("N")), ("b", branchId), ("m", member), ("s", status), ("u", user), ("e", endsIn), ("d", doorEndsIn));
    }

    [Fact]
    public async Task Auto_renew_raises_the_next_invoice_once_as_the_system_and_leaves_closed_branches_alone()
    {
        var open = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        var closed = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
            VALUES (@b,'closure','{"closedAt":"2026-01-01T00:00:00.000Z","reason":"Moved"}'::jsonb,1,@u,now())
            """,
            ("b", closed.BranchId), ("u", closed.UserId));
        var due = await SeedRenewableAsync(open.BranchId, endsIn: 3, autoRenew: true);
        var later = await SeedRenewableAsync(open.BranchId, endsIn: 60, autoRenew: true);
        var byHand = await SeedRenewableAsync(open.BranchId, endsIn: 3, autoRenew: false);
        var elsewhere = await SeedRenewableAsync(closed.BranchId, endsIn: 3, autoRenew: true);

        await RunAsync("forge-auto-renew");
        await RunAsync("forge-auto-renew");

        (await _db.ScalarAsync<string>(
            $"SELECT string_agg(r.previous_membership_id || ':' || r.status || ':' || i.status || ':' || i.total_minor, ',') FROM forge.memberships r "
            + $"JOIN forge.invoices i ON i.membership_id=r.id WHERE r.previous_membership_id IN ('{due}','{later}','{byHand}','{elsewhere}')"))
            .Should().Be($"{due}:scheduled:open:1000", "only the due one renews, and only once");
        (await _db.ScalarAsync<long>($"SELECT count(*) FROM forge.payments WHERE branch_id='{open.BranchId}'")).Should().Be(0, "nothing is charged");
        (await _db.ScalarAsync<string>($"SELECT string_agg(DISTINCT actor_role || ':' || coalesce(actor_user_id,'-'), ',') FROM forge.audit_events WHERE branch_id='{open.BranchId}'"))
            .Should().Be("anonymous:-", "the job is audited as the system");
    }

    [Fact]
    public async Task Refund_check_settles_waiting_refunds_in_every_branch_whose_provider_answers()
    {
        var open = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        var closed = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        var broken = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
            VALUES (@b,'closure','{"closedAt":"2026-01-01T00:00:00.000Z","reason":"Moved"}'::jsonb,1,@u,now())
            """,
            ("b", closed.BranchId), ("u", closed.UserId));
        var first = await SeedWaitingRefundAsync(open);
        var second = await SeedWaitingRefundAsync(closed);
        var stuck = await SeedWaitingRefundAsync(broken);
        _refunds.Unreachable = stuck;

        await RunAsync("forge-refund-check");
        await RunAsync("forge-refund-check");

        (await _db.ScalarAsync<string>(
            $"SELECT string_agg(status, ',' ORDER BY status) FROM forge.payment_refund_requests WHERE id IN ('{first}','{second}')"))
            .Should().Be("processed,processed", "a closed branch still gives money back");
        (await _db.ScalarAsync<string>($"SELECT status FROM forge.payment_refund_requests WHERE id='{stuck}'")).Should().Be("pending");
        (await _db.ScalarAsync<long>(
            $"SELECT count(*) FROM forge.refunds WHERE branch_id IN ('{open.BranchId}','{closed.BranchId}','{broken.BranchId}')"))
            .Should().Be(2, "each is recorded once");
        _refunds.Asked.Should().Contain(stuck).And.OnlyHaveUniqueItems("a refund just asked about is left alone for a few minutes");
    }

    [Fact]
    public async Task Payment_check_records_what_was_paid_while_nobody_was_looking()
    {
        var owner = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        var broken = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        var paid = await SeedOpenPaymentAsync(owner, "10 minutes");
        var waiting = await SeedOpenPaymentAsync(owner, "10 minutes");
        var ended = await SeedOpenPaymentAsync(owner, "25 hours");
        var fresh = await SeedOpenPaymentAsync(owner, "10 seconds");
        var stuck = new[] { await SeedOpenPaymentAsync(broken, "10 minutes"), await SeedOpenPaymentAsync(broken, "10 minutes") };
        _refunds.Links[paid] = new PaymentLink(paid, "https://rzp.example.test", "paid", new CapturedPayment("pay_" + paid, 5000));
        _refunds.Links[ended] = new PaymentLink(ended, "https://rzp.example.test", "expired", null);
        _refunds.DownLinks = stuck;

        await RunAsync("forge-payment-check");
        await RunAsync("forge-payment-check");

        async Task<string> StatusAsync(string id) => (await _db.ScalarAsync<string>($"SELECT status FROM forge.payment_requests WHERE id='{id}'"))!;
        (await StatusAsync(paid)).Should().Be("paid");
        (await StatusAsync(waiting)).Should().Be("open");
        (await StatusAsync(ended)).Should().Be("expired");
        (await _db.ScalarAsync<string>(
            $"SELECT string_agg(p.external_reference || ':' || a.invoice_id || ':' || a.amount_minor, ',') FROM forge.payments p JOIN forge.payment_allocations a ON a.payment_id=p.id WHERE p.branch_id='{owner.BranchId}'"))
            .Should().Be($"pay_{paid}:{paid}:5000", "it is recorded once");
        _refunds.AskedLinks.Should().NotContain(fresh, "its payment screen still asks by itself").And.OnlyHaveUniqueItems();
        _refunds.AskedLinks.Intersect(stuck).Should().ContainSingle("a provider that is down is asked once per run");
    }

    private async Task<string> SeedOpenPaymentAsync(SeededSession owner, string age)
    {
        var member = await SeedMemberAsync(owner.BranchId);
        var id = "opr_" + Guid.NewGuid().ToString("N");
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.provider_connectors
              (branch_id,category,provider,api_key_id,api_key_ciphertext,enabled,updated_by,updated_at,created_at)
              VALUES (@b,'payment','razorpay','rzp_test_notarealkey','cipher',true,@u,now(),now()) ON CONFLICT DO NOTHING;
            INSERT INTO forge.invoices (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
              VALUES (@r,@b,@m,@r,current_date,current_date,'open',5000,'INR',1,'seed',now());
            INSERT INTO forge.payment_requests
              (id,branch_id,invoice_id,provider,amount_minor,currency,status,provider_link_id,expires_at,created_by,created_at,updated_at)
              VALUES (@r,@b,@r,'razorpay',5000,'INR','open',@r,now() - @age::interval + interval '24 hours',@u,now() - @age::interval,now());
            """,
            ("r", id), ("b", owner.BranchId), ("m", member), ("u", owner.UserId), ("age", age));
        return id;
    }

    private async Task<string> SeedWaitingRefundAsync(SeededSession owner)
    {
        var member = await SeedMemberAsync(owner.BranchId);
        var id = "rfr_" + Guid.NewGuid().ToString("N");
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.provider_connectors
              (branch_id,category,provider,api_key_id,api_key_ciphertext,enabled,updated_by,updated_at,created_at)
              VALUES (@b,'payment','razorpay','rzp_test_notarealkey','cipher',true,@u,now(),now());
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,external_reference,recorded_by,created_at)
              VALUES (@r,@b,@m,5000,'INR','razorpay',now(),'pay_' || @r,'webhook:razorpay',now());
            INSERT INTO forge.payment_refund_requests
              (id,branch_id,payment_id,provider,amount_minor,currency,reason,deallocations,status,last_checked_at,created_by,created_at,updated_at)
              VALUES (@r,@b,@r,'razorpay',5000,'INR','Moved away','[]'::jsonb,'pending',now()-interval '10 minutes',@u,now()-interval '20 minutes',now());
            """,
            ("r", id), ("b", owner.BranchId), ("m", member), ("u", owner.UserId));
        return id;
    }

    private async Task<string> SeedRenewableAsync(string branchId, int endsIn, bool autoRenew)
    {
        var member = await SeedMemberAsync(branchId);
        var id = "ren_" + Guid.NewGuid().ToString("N");
        await _db.ExecuteAsync(
            """
            INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES (@p,@b,'Monthly','',true,1,now());
            INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
              VALUES (@p,@p,1,30,1000,'INR',true,20,'2020-01-01',now());
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at,auto_renew)
              VALUES (@p,@b,@m,@p,current_date - 5,current_date + @ends,'active',1000,'INR','seed',now(),@auto);
            """,
            ("p", id), ("b", branchId), ("m", member), ("ends", endsIn), ("auto", autoRenew));
        return id;
    }

    [Fact]
    public async Task Auth_erasure_retries_queued_identities_and_stops_when_the_service_is_unavailable()
    {
        var first = Guid.NewGuid();
        var second = Guid.NewGuid();
        await _db.ExecuteAsync(
            "INSERT INTO forge.auth_erasure_tasks (auth_user_id,member_id,created_at) VALUES (@a,'mem_a',now() - interval '2 minutes'), (@b,'mem_b',now() - interval '1 minute')",
            ("a", first), ("b", second));

        _eraser.Available = false;
        await RunAsync("forge-auth-erasure");
        (await _db.ScalarAsync<long>("SELECT count(*) FROM forge.auth_erasure_tasks")).Should().Be(2, "an outage keeps every task queued");
        _eraser.Calls.Should().ContainSingle("the pass stops at the first unavailable answer");

        _eraser.Available = true;
        await RunAsync("forge-auth-erasure");
        (await _db.ScalarAsync<long>("SELECT count(*) FROM forge.auth_erasure_tasks")).Should().Be(0);
        _eraser.Calls.Should().Equal(first.ToString(), first.ToString(), second.ToString());
    }

    [Fact]
    public async Task A_held_lock_skips_the_run()
    {
        await _db.ExecuteAsync(
            "INSERT INTO forge.auth_erasure_tasks (auth_user_id,member_id) VALUES (@a,'mem_lock')", ("a", Guid.NewGuid()));
        await using var holder = new NpgsqlConnection(_db.AdminConnection);
        await holder.OpenAsync();
        await using (var take = new NpgsqlCommand($"SELECT pg_advisory_lock(hashtext('{RecurringTaskJob.LockKey("forge-auth-erasure")}'))", holder))
        {
            await take.ExecuteScalarAsync();
        }

        await RunAsync("forge-auth-erasure");
        _eraser.Calls.Should().BeEmpty();
    }

    /// <summary>A door gateway that answers <see cref="Punches"/>; the "broken" address refuses.</summary>
    private sealed class FakeDoor : IBiometricGateway
    {
        public string Punches { get; set; } = "[]";

        public System.Collections.Concurrent.ConcurrentQueue<string> Asked { get; } = [];

        public Task<BiometricReply> GetPunchDataAsync(
            BiometricConnection connection, string fromDate, string toDate, string? deviceId, string? userId, CancellationToken cancellationToken)
        {
            Asked.Enqueue(connection.BaseUrl);
            if (connection.BaseUrl.Contains("broken", StringComparison.Ordinal))
            {
                throw new Forge.SharedKernel.Problems.ForgeProblemException(502, "biometric-gateway-unreachable", "Door is offline.");
            }

            using var document = System.Text.Json.JsonDocument.Parse(Punches);
            return Task.FromResult(new BiometricReply("OK", document.RootElement.EnumerateArray().Select(e => e.Clone()).ToList()));
        }

        public string NormalizeBaseUrl(string rawUrl, bool allowLanHttp) => rawUrl;

        public Task<BiometricReply> GetDeviceListAsync(BiometricConnection connection, string? serialNumber, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<BiometricReply> SyncTimeAsync(BiometricConnection connection, IReadOnlyList<string> deviceList, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<BiometricReply> PullLogsAsync(
            BiometricConnection connection, IReadOnlyList<string> deviceList, string? fromDate, string? toDate, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<BiometricReply> GetCommandsAsync(BiometricConnection connection, bool executed, string? transferToDevice, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<BiometricReply> GetUserDetailsAsync(BiometricConnection connection, string? userId, string? deviceId, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task AddUserAsync(
            BiometricConnection connection, string userId, string name, string deviceId, string? accessFrom, string? accessTo, string? card, CancellationToken cancellationToken) =>
            Change(connection, $"add {userId} {accessTo?[..10]}");

        public Task DeleteUserAsync(BiometricConnection connection, string userId, string deviceId, CancellationToken cancellationToken) =>
            Change(connection, $"delete {userId}");

        public System.Collections.Concurrent.ConcurrentQueue<string> Changes { get; } = [];

        private Task Change(BiometricConnection connection, string change)
        {
            Changes.Enqueue(change);
            return connection.BaseUrl.Contains("broken", StringComparison.Ordinal)
                ? throw new Forge.SharedKernel.Problems.ForgeProblemException(502, "biometric-gateway-unreachable", "Door is offline.")
                : Task.CompletedTask;
        }
    }

    [Fact]
    public async Task Tasks_wait_while_writes_are_paused()
    {
        var owner = await _db.SeedSessionAsync(new SessionSeed { Role = "owner", TimeZone = "UTC" });
        await SeedDoorAsync(owner, "https://door.example.test", enabled: true);
        await using var paused = _worker.WithWebHostBuilder(builder => builder.UseSetting("Forge:Capacity:WriteLock", "true"));
        await using var scope = paused.Services.CreateAsyncScope();

        await scope.ServiceProvider.GetRequiredService<RecurringTaskJob>().RunAsync("forge-punch-fetch", CancellationToken.None);

        _door.Asked.Should().BeEmpty();
    }

    private sealed class FakeEraser : IAuthIdentityEraser
    {
        public bool Available { get; set; } = true;

        public List<string> Calls { get; } = [];

        public Task<bool> DeleteUserAsync(string authUserId, CancellationToken cancellationToken)
        {
            Calls.Add(authUserId);
            return Task.FromResult(Available);
        }
    }

    private sealed class FakeRefunds : IPaymentGateway
    {
        public string? Unreachable { get; set; }

        public System.Collections.Concurrent.ConcurrentQueue<string> Asked { get; } = [];

        /// <summary>By link id; a link not listed is still waiting.</summary>
        public System.Collections.Concurrent.ConcurrentDictionary<string, PaymentLink> Links { get; } = [];

        public IReadOnlyList<string> DownLinks { get; set; } = [];

        public System.Collections.Concurrent.ConcurrentQueue<string> AskedLinks { get; } = [];

        public Task<ProviderRefund?> FindRefundAsync(PaymentGatewayKeys keys, string paymentId, string requestId, CancellationToken cancellationToken)
        {
            Asked.Enqueue(requestId);
            return requestId == Unreachable
                ? throw new InvalidOperationException("The provider is down.")
                : Task.FromResult<ProviderRefund?>(new ProviderRefund("rfnd_" + requestId[^20..], 5000, "processed", requestId));
        }

        public Task<ProviderRefund> CreateRefundAsync(PaymentGatewayKeys keys, NewProviderRefund refund, CancellationToken cancellationToken) =>
            throw new NotSupportedException("It was already made.");

        public Task VerifyKeysAsync(PaymentGatewayKeys keys, CancellationToken cancellationToken) => throw new NotSupportedException();

        public Task<PaymentLink> CreateLinkAsync(PaymentGatewayKeys keys, NewPaymentLink link, CancellationToken cancellationToken) => throw new NotSupportedException();

        public Task<PaymentLink?> FindLinkAsync(PaymentGatewayKeys keys, string reference, CancellationToken cancellationToken) => throw new NotSupportedException();

        public Task<PaymentLink> GetLinkAsync(PaymentGatewayKeys keys, string linkId, CancellationToken cancellationToken)
        {
            AskedLinks.Enqueue(linkId);
            return DownLinks.Contains(linkId)
                ? throw new Forge.SharedKernel.Problems.ForgeProblemException(502, "payment-provider-unavailable", "Razorpay did not answer.")
                : Task.FromResult(Links.GetValueOrDefault(linkId) ?? new PaymentLink(linkId, "https://rzp.example.test", "created", null));
        }

        public Task<PaymentLink> CancelLinkAsync(PaymentGatewayKeys keys, string linkId, CancellationToken cancellationToken) => throw new NotSupportedException();
    }

    private sealed class FakeRelay : IProviderConnectivity
    {
        private readonly TaskCompletionSource _enough = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _delivered;

        /// <summary>The recipient "down" gets no answer, and not before this many others were delivered.</summary>
        public int DownUntilDelivered { get; set; }

        public List<string> Bodies { get; } = [];

        public string ProtectSecret(string plaintext, string aad) => plaintext;

        public string UnprotectSecret(string ciphertext, string aad) => "relay-secret";

        public string MaskSecret(string plaintext) => "****";

        public string NormalizeEndpoint(string rawUrl) => rawUrl;

        public string AssertStrongSecret(string secret, int minLength, string label) => secret;

        public string Redact(string raw, IEnumerable<string> secrets) => secrets.Aggregate(raw, (text, s) => text.Replace(s, "[redacted]", StringComparison.Ordinal));

        public Task AssertSafeTargetAsync(string url, CancellationToken cancellationToken) => Task.CompletedTask;

        public async Task<string?> DeliverAsync(MessagingDelivery delivery, CancellationToken cancellationToken)
        {
            lock (Bodies)
            {
                Bodies.Add(delivery.Body);
            }

            if (delivery.Body.Contains("\"recipient\":\"fail\"", StringComparison.Ordinal))
            {
                throw new MessagingDeliveryException("relay-secret rejected (HTTP 502)");
            }

            if (delivery.Body.Contains("\"recipient\":\"down\"", StringComparison.Ordinal))
            {
                await _enough.Task.WaitAsync(TimeSpan.FromSeconds(20), cancellationToken);
                throw new MessagingDeliveryException("Delivery attempt failed.", new HttpRequestException("No answer."));
            }

            var delivered = Interlocked.Increment(ref _delivered);
            if (delivered == DownUntilDelivered)
            {
                _enough.SetResult();
            }

            return $"dlv_{delivered}";
        }
    }
}
