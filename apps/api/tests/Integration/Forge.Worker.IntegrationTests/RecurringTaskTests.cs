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
            builder.UseSetting("Serilog:MinimumLevel:Default", "Warning");
            builder.ConfigureTestServices(services =>
            {
                services.AddSingleton<IProviderConnectivity>(_relay);
                services.AddScoped<IAuthIdentityEraser>(_ => _eraser);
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

    private Task SeedReminderAsync(string id, string branchId, string memberId, string recipient, string userId, int attempts = 0, int maxAttempts = 4) =>
        _db.ExecuteAsync(
            """
            INSERT INTO forge.reminder_jobs (id,branch_id,member_id,channel,template_key,recipient,payload_json,attempt_count,max_attempts,next_attempt_at,created_by,created_at)
            VALUES (@id,@b,@m,'sms','renewal_due',@r,'{"z":1,"a":2}'::jsonb,@n,@max,now() - interval '1 minute',@u,now())
            """,
            ("id", id), ("b", branchId), ("m", memberId), ("r", recipient), ("n", attempts), ("max", maxAttempts), ("u", userId));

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
        var ok = "rem_" + Guid.NewGuid().ToString("N");
        var retry = "rem_" + Guid.NewGuid().ToString("N");
        var exhausted = "rem_" + Guid.NewGuid().ToString("N");
        var untouched = "rem_" + Guid.NewGuid().ToString("N");
        await SeedReminderAsync(ok, configured.BranchId, member, "+911111111111", configured.UserId);
        await SeedReminderAsync(retry, configured.BranchId, member, "fail", configured.UserId);
        await SeedReminderAsync(exhausted, configured.BranchId, member, "fail", configured.UserId, attempts: 3, maxAttempts: 4);
        await SeedReminderAsync(untouched, disabled.BranchId, other, "+912222222222", disabled.UserId);

        await RunAsync("forge-reminder-dispatch");

        (await _db.ScalarAsync<string>($"SELECT status || ':' || provider_delivery_id FROM forge.reminder_jobs WHERE id='{ok}'")).Should().Be("sent:dlv_1");
        (await _db.ScalarAsync<string>($"SELECT status || ':' || attempt_count FROM forge.reminder_jobs WHERE id='{retry}'")).Should().Be("retry_scheduled:1");
        (await _db.ScalarAsync<string>($"SELECT status || ':' || attempt_count FROM forge.reminder_jobs WHERE id='{exhausted}'")).Should().Be("failed:4");
        (await _db.ScalarAsync<string>($"SELECT status FROM forge.reminder_jobs WHERE id='{untouched}'")).Should().Be("queued", "the branch's gateway is disabled");
        _relay.Bodies.Should().Contain(b => b.Contains($"\"jobId\":\"{ok}\"", StringComparison.Ordinal) && b.EndsWith("\"payload\":{\"a\":2,\"z\":1}}", StringComparison.Ordinal));
        (await _db.ScalarAsync<string>(
            $"SELECT actor_role || ':' || entity_id FROM forge.audit_events WHERE action='reminder.batch_dispatched' AND branch_id='{configured.BranchId}'"))
            .Should().Be($"anonymous:{configured.BranchId}");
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

    private sealed class FakeRelay : IProviderConnectivity
    {
        private int _delivered;

        public List<string> Bodies { get; } = [];

        public string ProtectSecret(string plaintext, string aad) => plaintext;

        public string UnprotectSecret(string ciphertext, string aad) => "relay-secret";

        public string MaskSecret(string plaintext) => "****";

        public string NormalizeEndpoint(string rawUrl) => rawUrl;

        public string AssertStrongSecret(string secret, int minLength, string label) => secret;

        public string Redact(string raw, IEnumerable<string> secrets) => secrets.Aggregate(raw, (text, s) => text.Replace(s, "[redacted]", StringComparison.Ordinal));

        public Task AssertSafeTargetAsync(string url, CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<string?> DeliverAsync(MessagingDelivery delivery, CancellationToken cancellationToken)
        {
            lock (Bodies)
            {
                Bodies.Add(delivery.Body);
            }

            if (delivery.Body.Contains("\"recipient\":\"fail\"", StringComparison.Ordinal))
            {
                throw new MessagingDeliveryException("relay-secret rejected (HTTP 502)");
            }

            return Task.FromResult<string?>($"dlv_{Interlocked.Increment(ref _delivered)}");
        }
    }
}
