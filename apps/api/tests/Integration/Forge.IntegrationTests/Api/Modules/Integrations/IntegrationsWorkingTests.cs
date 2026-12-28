using System.Net;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Modules.Integrations.Application;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace Forge.IntegrationTests.Api.Modules.Integrations;

/// <summary>
/// What the connections really do against PostgreSQL (integrations-working.test.ts is the BFF twin): consent is checked
/// again at sending time, a gateway is verified only by an accepted message, and refunds reach the accounting file.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class IntegrationsWorkingTests(ApiDatabase database) : IAsyncLifetime
{
    private readonly FakeRelay _relay = new();
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(database.RuntimeConnection, services: s => s.Replace(ServiceDescriptor.Singleton<IProviderConnectivity>(_relay)));
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task Sending_skips_members_who_opted_out_and_reports_the_gateway_honestly()
    {
        var owner = await database.SeedSessionAsync();
        const string gateway = """{"provider":"webhook","endpointUrl":"https://relay.example.com/send","secret":"not-a-real-secret-0123456789","enabled":true}""";
        (await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/messaging", owner.RawToken, gateway)).Status.Should().Be(HttpStatusCode.OK);
        (await StatusAsync(owner.RawToken)).Should().Be("Configured but not verified");

        var stays = await QueueAsync(owner, optIn: true);
        var leaves = await QueueAsync(owner, optIn: false);

        _relay.Refusal = "Unknown sender";
        var refused = await SendAsync(HttpMethod.Post, "/api/v1/integrations/reminders/dispatch", owner.RawToken);
        refused.Status.Should().Be(HttpStatusCode.OK, refused.Body.ToString());
        refused.Body.GetRawText().Should().Be("""{"processed":1,"sent":0,"retried":1,"failed":0,"skipped":1}""");
        _relay.Delivered.Should().ContainSingle().Which.Should().Contain(stays);
        (await database.ScalarAsync<string>("SELECT status FROM forge.reminder_jobs WHERE id=@i", null, ("i", leaves))).Should().Be("skipped_opt_out");
        (await StatusAsync(owner.RawToken)).Should().Be("Failed: Unknown sender");

        _relay.Refusal = null;
        await database.ExecuteAsync("UPDATE forge.reminder_jobs SET next_attempt_at=now() WHERE id=@i", ("i", stays));
        var sent = await SendAsync(HttpMethod.Post, "/api/v1/integrations/reminders/dispatch", owner.RawToken);
        sent.Body.GetProperty("sent").GetInt32().Should().Be(1);
        (await StatusAsync(owner.RawToken)).Should().MatchRegex("^Connected and last verified on \\d{4}-\\d{2}-\\d{2}$");

        // Saving the same settings keeps the verification; a new address starts over.
        await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/messaging", owner.RawToken, """{"provider":"webhook","endpointUrl":"https://relay.example.com/send","enabled":true}""");
        (await StatusAsync(owner.RawToken)).Should().StartWith("Connected and last verified on");
        // The stored secret never follows the address to another host: it has to be entered again.
        var moved = await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/messaging", owner.RawToken, """{"provider":"webhook","endpointUrl":"https://other.example.com/send","enabled":true}""");
        moved.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        moved.Body.GetProperty("detail").GetString().Should().Be("Enter the API secret again when you change the gateway address.");
        await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/messaging", owner.RawToken, gateway.Replace("relay.example.com", "other.example.com", StringComparison.Ordinal));
        (await StatusAsync(owner.RawToken)).Should().Be("Configured but not verified");
    }

    [Theory]
    [InlineData("""{"sendFrom":"09:00","sendTo":"21:00"}""", null)]
    [InlineData("""{"sendFrom":"18:00","sendTo":"02:00"}""", null)]
    [InlineData("""{"sendFrom":null,"sendTo":null}""", null)]
    [InlineData("""{"sendFrom":"09:00"}""", "Enter both a start and an end time.")]
    [InlineData("""{"sendFrom":"9:00","sendTo":"21:00"}""", "Enter sending times as HH:MM, such as 09:00.")]
    [InlineData("""{"sendFrom":"09:00","sendTo":"24:00"}""", "Enter sending times as HH:MM, such as 09:00.")]
    [InlineData("""{"sendFrom":"09:00","sendTo":"09:00"}""", "The start and end of the sending hours must differ.")]
    public async Task Sending_hours_are_checked_and_returned(string config, string? problem)
    {
        var owner = await database.SeedSessionAsync();
        var saved = await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/messaging", owner.RawToken, $$"""{"provider":"webhook","config":{{config}}}""");
        if (problem is null)
        {
            saved.Status.Should().Be(HttpStatusCode.OK, saved.Body.ToString());
            JsonElement.DeepEquals(saved.Body.GetProperty("item").GetProperty("config"), JsonDocument.Parse(config).RootElement).Should().BeTrue();
        }
        else
        {
            saved.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
            saved.Body.GetProperty("detail").GetString().Should().Be(problem);
        }
    }

    [Fact]
    public async Task The_day_book_lists_refunds_of_this_branch_only()
    {
        var owner = await database.SeedSessionAsync();
        var other = await database.SeedSessionAsync();
        var refund = await SeedRefundAsync(owner);
        var foreign = await SeedRefundAsync(other);

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/reports/day_book?from=2026-01-01&to=2026-01-31&format=csv");
        request.WithSession(owner.RawToken);
        using var response = await _client.SendAsync(request);
        var csv = await response.Content.ReadAsStringAsync();
        csv.Should().Contain("\"Payment\"").And.Contain("\"Refund\"").And.Contain(refund).And.NotContain(foreign);
        csv.Split('\n').Single(line => line.Contains("\"Refund\"", StringComparison.Ordinal)).Should().Contain("2026-01-16").And.Contain("40.00");
    }

    private async Task<string> SeedRefundAsync(SeededSession owner)
    {
        var member = await SeedMemberAsync(owner);
        var suffix = Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
            VALUES (@p,@b,@m,10000,'INR','cash','2026-01-10T06:00:00Z',@u,'2026-01-10T06:00:00Z')
            """,
            ("p", "pay_" + suffix), ("b", owner.BranchId), ("m", member), ("u", owner.UserId));
        // 20:00 UTC on the 15th is the 16th in Asia/Kolkata.
        await database.ExecuteAsync(
            """
            INSERT INTO forge.refunds (id,branch_id,payment_id,amount_minor,reason,approved_by,created_by,created_at)
            VALUES (@r,@b,@p,4000,'Test',@u,@u,'2026-01-15T20:00:00Z')
            """,
            ("r", "ref_" + suffix), ("b", owner.BranchId), ("p", "pay_" + suffix), ("u", owner.UserId));
        return "ref_" + suffix;
    }

    private async Task<string> SeedMemberAsync(SeededSession owner)
    {
        var id = "mem_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Int','Member','+919876543210','m@example.com',true,'active',1,now())
            """,
            ("m", id), ("b", owner.BranchId), ("code", "W" + Random.Shared.Next(100000, 999999)));
        return id;
    }

    /// <summary>A queued SMS; with <paramref name="optIn"/> false the member withdraws consent after it was queued.</summary>
    private async Task<string> QueueAsync(SeededSession owner, bool optIn)
    {
        var member = await SeedMemberAsync(owner);
        await SendAsync(HttpMethod.Put, $"/api/v1/members/{member}/messaging-consent", owner.RawToken, """{"smsOptIn":true}""");
        var queued = await SendAsync(HttpMethod.Post, "/api/v1/integrations/reminders", owner.RawToken, $$"""{"memberId":"{{member}}","channel":"sms","templateKey":"renewal"}""");
        queued.Body.GetProperty("status").GetString().Should().Be("queued");
        if (!optIn)
        {
            await SendAsync(HttpMethod.Put, $"/api/v1/members/{member}/messaging-consent", owner.RawToken, """{"smsOptIn":false,"emailOptIn":true}""");
        }

        return queued.Body.GetProperty("id").GetString()!;
    }

    private async Task<string> StatusAsync(string token) =>
        (await SendAsync(HttpMethod.Get, "/api/v1/settings", token)).Body.GetProperty("integrations").EnumerateArray()
            .Single(i => i.GetProperty("name").GetString() == "SMS / WhatsApp / email").GetProperty("status").GetString()!;

    private async Task<(HttpStatusCode Status, JsonElement Body)> SendAsync(HttpMethod method, string path, string token, string? json = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (method == HttpMethod.Get)
        {
            request.WithSession(token);
        }
        else
        {
            request.WithSessionAndCsrf(token).Json(json ?? "{}");
        }

        using var response = await _client.SendAsync(request);
        return (response.StatusCode, JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone());
    }

    /// <summary>A relay that records deliveries, or refuses them with <see cref="Refusal"/>; no network.</summary>
    private sealed class FakeRelay : IProviderConnectivity
    {
        public string? Refusal { get; set; }

        public List<string> Delivered { get; } = [];

        public string ProtectSecret(string plaintext, string aad) => plaintext;

        public string UnprotectSecret(string ciphertext, string aad) => ciphertext;

        public string MaskSecret(string plaintext) => "masked";

        public string NormalizeEndpoint(string rawUrl) => rawUrl;

        public string AssertStrongSecret(string secret, int minLength, string label) => secret;

        public string Redact(string raw, IEnumerable<string> secrets) => raw;

        public Task AssertSafeTargetAsync(string url, CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<string?> DeliverAsync(MessagingDelivery delivery, CancellationToken cancellationToken)
        {
            Delivered.Add(delivery.Body);
            return Refusal is null ? Task.FromResult<string?>("d1") : throw new MessagingDeliveryException(Refusal);
        }
    }
}
