using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Forge.Infrastructure.Security.Supabase;
using Forge.IntegrationTests.Database;
using Forge.Modules.Integrations.Application;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules.Integrations;

/// <summary>
/// Provider connectors, messaging consent, reminders, and payment webhooks served by
/// Forge.Modules.Integrations, restating integrations.ts: masked secrets and validation, consent defaults and
/// anonymized members, opt-out skips and idempotent reminders, webhook signatures and invoice matching, and the CSV.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class IntegrationsTests(ApiDatabase database) : IAsyncLifetime
{
    // Not a real key: a fixed test value. Keep it obviously fake so secret scanners do not flag it.
    private const string Secret = "forge_integration_test_secret_not_real";
    private readonly FakePasswordVerifier _passwords = new();
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(database.RuntimeConnection, services: s => s.AddSingleton<IPasswordVerifier>(_passwords));
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response)> SendAsync(
        HttpMethod method, string path, string token, string? json = null)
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

        var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        var body = text.Length == 0 || response.Content.Headers.ContentType?.MediaType == "text/csv"
            ? default
            : JsonDocument.Parse(text).RootElement.Clone();
        return (response.StatusCode, body, response);
    }

    private static string Detail(JsonElement body) => body.GetProperty("detail").GetString()!;

    private async Task<string> SeedMemberAsync(SeededSession owner, string status = "active", string? email = "m@example.com", string? phone = "+919876543210")
    {
        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Int','Member',@p,@e,true,@status,1,now())
            """,
            ("m", memberId), ("b", owner.BranchId), ("code", "I" + Random.Shared.Next(100000, 999999)), ("p", phone), ("e", email), ("status", status));
        return memberId;
    }

    [Fact]
    public async Task Providers_validate_encrypt_and_mask_secrets()
    {
        var authUserId = Guid.NewGuid();
        var owner = await database.SeedSessionAsync(new SessionSeed { AuthUserId = authUserId });
        _passwords.Accept(FakePasswordVerifier.Password, authUserId);
        var token = owner.RawToken;

        Detail((await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/crm", token, """{"provider":"x"}""")).Body)
            .Should().Be("Invalid category.");
        Detail((await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/messaging", token, """{"provider":"relay","enabled":true}""")).Body)
            .Should().Be("An HTTPS messaging relay/gateway endpointUrl is required when enabling messaging.");
        Detail((await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/messaging", token, """{"provider":"relay","endpointUrl":"http://relay.example.com"}""")).Body)
            .Should().Be("External provider endpoints must use HTTPS.");
        Detail((await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/payment", token, """{"provider":"stripe","enabled":true}""")).Body)
            .Should().Be("Only razorpay is supported for payment integration.");
        Detail((await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/payment", token, """{"provider":"razorpay","enabled":true,"currentPassword":"correct horse"}""")).Body)
            .Should().Be("A webhook/API signing secret is required to enable payment integration.");
        Detail((await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/payment", token, """{"provider":"razorpay","secret":"short"}""")).Body)
            .Should().Be("payment signing / API secret must be at least 24 characters long.");

        var saved = await SendAsync(
            HttpMethod.Put, "/api/v1/integrations/providers/payment", token, $$$"""{"provider":"razorpay","enabled":true,"secret":"{{{Secret}}}","config":{"mode":"test"},"currentPassword":"correct horse"}""");
        saved.Status.Should().Be(HttpStatusCode.OK, saved.Body.ToString());
        var item = saved.Body.GetProperty("item");
        item.GetProperty("provider").GetString().Should().Be("razorpay");
        item.GetProperty("version").GetInt32().Should().Be(1);
        item.GetProperty("secretMask").GetString().Should().NotContain(Secret);
        item.GetProperty("config").GetProperty("mode").GetString().Should().Be("test");

        var stored = await database.ScalarAsync<string>(
            "SELECT secret_ciphertext FROM forge.provider_connectors WHERE branch_id=@b AND category='payment'", null, ("b", owner.BranchId));
        stored.Should().NotContain(Secret);

        var noStepUp = await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/payment", token, """{"provider":"razorpay","enabled":true}""");
        noStepUp.Status.Should().Be(HttpStatusCode.Forbidden);
        noStepUp.Body.GetProperty("type").GetString().Should().EndWith("step-up-required");
        var again = await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/payment", token, """{"provider":"razorpay","enabled":true,"currentPassword":"correct horse"}""");
        again.Status.Should().Be(HttpStatusCode.OK, "the stored secret is kept when none is sent");
        again.Body.GetProperty("item").GetProperty("version").GetInt32().Should().Be(2);

        var list = await SendAsync(HttpMethod.Get, "/api/v1/integrations/providers", token);
        list.Status.Should().Be(HttpStatusCode.OK);
        list.Body.GetProperty("items").EnumerateArray().Should().ContainSingle(p => p.GetProperty("category").GetString() == "payment");
        list.Body.ToString().Should().NotContain(Secret);
    }

    [Fact]
    public async Task Messaging_consent_defaults_updates_and_rejects_anonymized_members()
    {
        var owner = await database.SeedSessionAsync();
        var token = owner.RawToken;
        var member = await SeedMemberAsync(owner);

        async Task<JsonElement> ConsentAsync() =>
            (await SendAsync(HttpMethod.Get, $"/api/v1/members/{member}", token)).Body.GetProperty("messagingConsent");
        var initial = await ConsentAsync();
        initial.GetProperty("smsOptIn").GetBoolean().Should().BeFalse();
        initial.GetProperty("updatedSource").GetString().Should().Be("default_opt_out");
        initial.GetProperty("updatedAt").ValueKind.Should().Be(JsonValueKind.Null);

        var updated = await SendAsync(HttpMethod.Put, $"/api/v1/members/{member}/messaging-consent", token, """{"smsOptIn":true,"emailOptIn":true}""");
        updated.Status.Should().Be(HttpStatusCode.OK, updated.Body.ToString());
        updated.Body.GetProperty("smsOptIn").GetBoolean().Should().BeTrue();
        updated.Body.GetProperty("whatsappOptIn").GetBoolean().Should().BeFalse();
        updated.Body.GetProperty("updatedSource").GetString().Should().Be("staff_desk");

        var read = await ConsentAsync();
        read.GetProperty("emailOptIn").GetBoolean().Should().BeTrue();
        read.GetProperty("updatedAt").GetString().Should().EndWith("Z");

        var anonymized = await SeedMemberAsync(owner, "anonymized");
        var refused = await SendAsync(HttpMethod.Put, $"/api/v1/members/{anonymized}/messaging-consent", token, """{"smsOptIn":true}""");
        refused.Status.Should().Be(HttpStatusCode.Conflict);
        Detail(refused.Body).Should().Be("Anonymized members cannot opt in to messaging.");

        (await SendAsync(HttpMethod.Put, "/api/v1/members/mem_missing/messaging-consent", token, """{"smsOptIn":true}""")).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Reminders_skip_opted_out_members_and_deduplicate_by_idempotency_key()
    {
        var owner = await database.SeedSessionAsync();
        var token = owner.RawToken;
        var member = await SeedMemberAsync(owner);
        var noEmail = await SeedMemberAsync(owner, email: null);

        Detail((await SendAsync(HttpMethod.Post, "/api/v1/integrations/reminders", token, $$"""{"memberId":"{{member}}","channel":"fax","templateKey":"t"}""")).Body)
            .Should().Be("Invalid channel.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/integrations/reminders", token, $$"""{"memberId":"{{noEmail}}","channel":"email","templateKey":"t"}""")).Body)
            .Should().Be("Member does not have a valid email address on file.");

        var skipped = await SendAsync(HttpMethod.Post, "/api/v1/integrations/reminders", token, $$"""{"memberId":"{{member}}","channel":"sms","templateKey":"renewal"}""");
        skipped.Status.Should().Be(HttpStatusCode.Created, skipped.Body.ToString());
        skipped.Body.GetProperty("status").GetString().Should().Be("skipped_opt_out");
        skipped.Body.GetProperty("optedIn").GetBoolean().Should().BeFalse();
        skipped.Body.GetProperty("recipient").GetString().Should().Be("+919876543210");

        await SendAsync(HttpMethod.Put, $"/api/v1/members/{member}/messaging-consent", token, """{"emailOptIn":true}""");
        var body = $$$"""{"memberId":"{{{member}}}","channel":"email","templateKey":"renewal","idempotencyKey":"k-{{{Guid.NewGuid():N}}}","payload":{"days":3}}""";
        var queued = await SendAsync(HttpMethod.Post, "/api/v1/integrations/reminders", token, body);
        queued.Status.Should().Be(HttpStatusCode.Created);
        queued.Body.GetProperty("status").GetString().Should().Be("queued");
        queued.Response.Headers.Location!.ToString().Should().Be("/api/v1/integrations/reminders");

        var replay = await SendAsync(HttpMethod.Post, "/api/v1/integrations/reminders", token, body);
        replay.Status.Should().Be(HttpStatusCode.OK);
        replay.Body.GetProperty("deduplicated").GetBoolean().Should().BeTrue();

        var list = await SendAsync(HttpMethod.Get, "/api/v1/integrations/providers", token);
        list.Body.GetProperty("reminders").EnumerateArray().Select(r => r.GetProperty("status").GetString()).Should().Equal("queued", "skipped_opt_out");
        (await SendAsync(HttpMethod.Get, "/api/v1/integrations/providers?limit=1", token)).Body.GetProperty("reminders").GetArrayLength().Should().Be(1);

        // Two runs at once never send the same reminder: a claimed job is not due again for ten minutes.
        await using (var scope = await _factory.Services.CreateSystemScopeAsync())
        {
            var store = scope.ServiceProvider.GetRequiredService<IIntegrationStore>();
            (await store.DueRemindersAsync(owner.BranchId, null, accountsOnly: false, CancellationToken.None)).Should().ContainSingle();
            (await store.DueRemindersAsync(owner.BranchId, null, accountsOnly: false, CancellationToken.None)).Should().BeEmpty();
        }

        var dispatch = await SendAsync(HttpMethod.Post, "/api/v1/integrations/reminders/dispatch", token);
        dispatch.Status.Should().Be(HttpStatusCode.Conflict);
        dispatch.Body.GetProperty("type").GetString().Should().EndWith("messaging-not-configured");
    }

    [Fact]
    public async Task Payment_webhooks_verify_signatures_and_match_open_invoices()
    {
        var authUserId = Guid.NewGuid();
        var owner = await database.SeedSessionAsync(new SessionSeed { AuthUserId = authUserId });
        _passwords.Accept(FakePasswordVerifier.Password, authUserId);
        var token = owner.RawToken;
        var member = await SeedMemberAsync(owner);
        var invoiceId = "inv_" + Guid.NewGuid().ToString("N");
        var number = "INV-" + Random.Shared.Next(100000, 999999);
        await database.ExecuteAsync(
            """
            INSERT INTO forge.invoices (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
            VALUES (@i,@b,@m,@n,current_date,current_date,'open',50000,'INR',1,@u,now())
            """,
            ("i", invoiceId), ("b", owner.BranchId), ("m", member), ("n", number), ("u", owner.UserId));
        (await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/payment", token, $$"""{"provider":"razorpay","enabled":true,"secret":"{{Secret}}","currentPassword":"correct horse"}"""))
            .Status.Should().Be(HttpStatusCode.OK);

        var paymentRef = "pay_" + Guid.NewGuid().ToString("N")[..14];
        var payload = Razorpay("payment.captured", paymentRef, number, 20000);
        var bad = await PostWebhookAsync(owner.BranchId, payload, new string('0', 64));
        bad.Status.Should().Be(HttpStatusCode.Unauthorized);
        bad.Body.GetProperty("type").GetString().Should().EndWith("invalid-webhook-signature");
        var legacy = await PostWebhookAsync(owner.BranchId, payload, "sha256=" + Sign(payload));
        legacy.Status.Should().Be(HttpStatusCode.Unauthorized, "only the raw-hex Razorpay signature is accepted");

        var accepted = await PostWebhookAsync(owner.BranchId, payload, null);
        accepted.Status.Should().Be(HttpStatusCode.OK, accepted.Body.ToString());
        accepted.Body.GetProperty("status").GetString().Should().Be("matched");
        accepted.Body.GetProperty("invoiceId").GetString().Should().Be(invoiceId);
        accepted.Body.GetProperty("duplicate").GetBoolean().Should().BeFalse();
        (await database.ScalarAsync<string>("SELECT status FROM forge.invoices WHERE id=@i", null, ("i", invoiceId))).Should().Be("partially_paid");

        var duplicate = await PostWebhookAsync(owner.BranchId, payload, null);
        duplicate.Status.Should().Be(HttpStatusCode.OK);
        duplicate.Body.GetProperty("duplicate").GetBoolean().Should().BeTrue();
        duplicate.Body.TryGetProperty("paymentId", out _).Should().BeFalse();

        // order.paid for the same payment must not record a second payment.
        var orderPaid = await PostWebhookAsync(owner.BranchId, Razorpay("order.paid", paymentRef, number, 20000), null);
        orderPaid.Status.Should().Be(HttpStatusCode.OK, orderPaid.Body.ToString());
        orderPaid.Body.GetProperty("duplicate").GetBoolean().Should().BeFalse();
        orderPaid.Body.GetProperty("status").GetString().Should().Be("duplicate");
        orderPaid.Body.GetProperty("paymentId").GetString().Should().Be(accepted.Body.GetProperty("paymentId").GetString());
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.payments WHERE external_reference=@r", null, ("r", paymentRef))).Should().Be(1);
        (await database.ScalarAsync<string>("SELECT method FROM forge.payments WHERE external_reference=@r", null, ("r", paymentRef))).Should().Be("razorpay");

        // Authorized-only payments are recorded but never settle an invoice.
        var authorized = await PostWebhookAsync(owner.BranchId, Razorpay("payment.authorized", "pay_auth" + Random.Shared.Next(100000, 999999), number, 5000, "authorized"), null);
        authorized.Body.GetProperty("status").GetString().Should().Be("unmatched");

        // Missing entity → 422.
        var empty = await PostWebhookAsync(owner.BranchId, """{"entity":"event","event":"payment.captured","payload":{}}""", null);
        empty.Status.Should().Be(HttpStatusCode.UnprocessableEntity);

        var list = await SendAsync(HttpMethod.Get, "/api/v1/integrations/providers", token);
        list.Status.Should().Be(HttpStatusCode.OK);
        list.Body.GetProperty("paymentEvents").GetArrayLength().Should().Be(3);
        list.Body.GetProperty("paymentEvents").EnumerateArray().Select(i => i.GetProperty("reconciliationStatus").GetString())
            .Should().BeEquivalentTo(["matched", "duplicate", "unmatched"]);
    }

    [Fact]
    public async Task Accounting_is_no_longer_a_connector()
    {
        // The accounting file is replaced by the monthly_accounts and day_book reports.
        var owner = await database.SeedSessionAsync();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.provider_connectors (branch_id,category,provider,config_json,enabled,version,updated_by,updated_at,created_at)
            VALUES (@b,'accounting','old_profile','{}',true,1,@u,now(),now())
            """,
            ("b", owner.BranchId), ("u", owner.UserId));

        (await SendAsync(HttpMethod.Get, "/api/v1/integrations/providers", owner.RawToken)).Body.GetProperty("items").GetArrayLength().Should().Be(0);
        (await SendAsync(HttpMethod.Put, "/api/v1/integrations/providers/accounting", owner.RawToken, """{"provider":"old_profile","enabled":true}"""))
            .Status.Should().Be(HttpStatusCode.UnprocessableEntity);
    }

    /// <summary>A Razorpay webhook body: the invoice number travels as the order receipt; notes are [] as Razorpay sends them.</summary>
    private static string Razorpay(string eventName, string paymentRef, string invoiceNumber, long amount, string status = "captured") =>
        JsonSerializer.Serialize(new
        {
            entity = "event",
            account_id = "acc_test",
            @event = eventName,
            contains = new[] { "payment", "order" },
            payload = new
            {
                payment = new { entity = new { id = paymentRef, entity = "payment", amount, currency = "INR", status, order_id = "order_" + paymentRef, notes = Array.Empty<string>() } },
                order = new { entity = new { id = "order_" + paymentRef, receipt = invoiceNumber, notes = Array.Empty<string>() } },
            },
            created_at = 1796823000,
        });

    private static string Sign(string payload) =>
        Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(Secret), Encoding.UTF8.GetBytes(payload)));

    private async Task<(HttpStatusCode Status, JsonElement Body)> PostWebhookAsync(string branchId, string payload, string? signature)
    {
        signature ??= Sign(payload);
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/webhooks/payments/{branchId}");
        request.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        request.Headers.TryAddWithoutValidation("X-Razorpay-Signature", signature);
        using var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, JsonDocument.Parse(text).RootElement.Clone());
    }
}
