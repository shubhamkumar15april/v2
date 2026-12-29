using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Forge.Infrastructure.Outbound;
using Forge.Infrastructure.Security.Supabase;
using Forge.IntegrationTests.Database;
using Forge.Modules.Billing.Application.Ledger;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules.Billing;

/// <summary>
/// Refunds through Razorpay (refunds.ts) against a faked Razorpay API on real PostgreSQL: the ledger is written once, and
/// only when the money went back. The same cases as apps/web/tests/database/refunds.test.ts.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class OnlineRefundTests(ApiDatabase database) : IAsyncLifetime
{
    // Not real keys: fixed test values. Keep them obviously fake so secret scanners do not flag them.
    private const string WebhookSecret = "forge_integration_test_secret_not_real";
    private readonly FakePasswordVerifier _passwords = new();
    private readonly FakeRefunds _razorpay = new();
    private readonly string _payment = "pay_" + Guid.NewGuid().ToString("N");
    private readonly string _invoice = "inv_" + Guid.NewGuid().ToString("N");
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;
    private SeededSession _owner = null!;

    /// <summary>A paid invoice: 900.00 of a 1,000.00 Razorpay payment is on it, 100.00 is credit.</summary>
    public async ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(
            database.RuntimeConnection,
            services: services =>
            {
                services.AddSingleton<IPasswordVerifier>(_passwords);
                services.AddHttpClient(OutboundHttp.ClientName).ConfigurePrimaryHttpMessageHandler(() => _razorpay);
            });
        _client = _factory.CreateApiClient();
        var authUserId = Guid.NewGuid();
        _owner = await database.SeedSessionAsync(new SessionSeed { AuthUserId = authUserId });
        _passwords.Accept(FakePasswordVerifier.Password, authUserId);
        var connected = await SendAsync(
            HttpMethod.Put,
            "/api/v1/integrations/providers/payment",
            $$"""
            {"provider":"razorpay","enabled":true,"currentPassword":"{{FakePasswordVerifier.Password}}","secret":"{{WebhookSecret}}",
             "keyId":"rzp_test_notarealkey","keySecret":"not_a_real_key_secret"}
            """);
        connected.Status.Should().Be(HttpStatusCode.OK, connected.Body.ToString());
        var member = "mem_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Refund','Member',true,'active',1,now())
            """,
            ("m", member), ("b", _owner.BranchId), ("code", "R" + Guid.NewGuid().ToString("N")[..10]));
        await database.ExecuteAsync(
            """
            INSERT INTO forge.invoices (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
            VALUES (@i,@b,@m,@i,current_date,current_date,'paid',90000,'INR',1,'test',now())
            """,
            ("i", _invoice), ("b", _owner.BranchId), ("m", member));
        await database.ExecuteAsync(
            """
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,external_reference,recorded_by,created_at)
            VALUES (@p,@b,@m,100000,'INR','razorpay',now(),@r,'webhook:razorpay',now())
            """,
            ("p", _payment), ("b", _owner.BranchId), ("m", member), ("r", Reference));
        await database.ExecuteAsync(
            """
            INSERT INTO forge.payment_allocations (id,branch_id,payment_id,invoice_id,amount_minor,created_by,created_at)
            VALUES (@a,@b,@p,@i,90000,'test',now())
            """,
            ("a", "al_" + Guid.NewGuid().ToString("N")), ("b", _owner.BranchId), ("p", _payment), ("i", _invoice));
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private string Reference => "pay_rzp" + _payment[^12..];

    [Fact]
    public async Task The_money_goes_back_and_is_recorded_once_even_when_the_press_arrives_twice()
    {
        (await ReadAsync()).GetProperty("canRefundOnline").GetBoolean().Should().BeTrue();
        var key = Guid.NewGuid().ToString("N");
        var first = await AskAsync(50_000, 40_000, key: key);
        first.Status.Should().Be(HttpStatusCode.Accepted, first.Body.ToString());
        first.Body.GetProperty("status").GetString().Should().Be("processed");
        var again = await AskAsync(50_000, 40_000, key: key);
        again.Body.ToString().Should().Be(first.Body.ToString());
        _razorpay.Made.Should().ContainSingle();

        var after = await ReadAsync();
        after.GetProperty("refundedMinor").GetInt64().Should().Be(50_000);
        after.GetProperty("netAllocatedMinor").GetInt64().Should().Be(50_000);
        after.GetProperty("refunds").EnumerateArray().Should().ContainSingle().Which.GetProperty("id").GetString()
            .Should().Be(first.Body.GetProperty("refundId").GetString());
        after.GetProperty("refundRequests").EnumerateArray().Should().ContainSingle();
        (await database.ScalarAsync<string>("SELECT status FROM forge.invoices WHERE id=@i", null, ("i", _invoice))).Should().Be("partially_paid");
        (await database.ScalarAsync<string>("SELECT approved_by FROM forge.refunds WHERE payment_id=@p", null, ("p", _payment))).Should().Be(_owner.UserId);
        (await database.ScalarAsync<string>(
            "SELECT string_agg(action,',' ORDER BY action) FROM forge.audit_events WHERE metadata->>'paymentId'=@p", null, ("p", _payment)))
            .Should().Be("payment.refund_requested,payment.refunded");
    }

    [Fact]
    public async Task A_refund_on_its_way_stays_out_of_the_ledger_until_the_webhook_confirms_it()
    {
        _razorpay.Next = "pending";
        (await AskAsync(20_000, 10_000)).Body.GetProperty("status").GetString().Should().Be("pending");
        (await ReadAsync()).GetProperty("refundedMinor").GetInt64().Should().Be(0);
        foreach (var throughProvider in new[] { true, false })
        {
            var second = await AskAsync(1_000, 0, throughProvider);
            second.Status.Should().Be(HttpStatusCode.Conflict);
            second.Body.GetProperty("type").GetString().Should().EndWith("refund-in-progress");
        }

        _razorpay.Made[0]["status"] = "processed";
        (await WebhookAsync("refund.processed", _razorpay.Made[0])).GetProperty("status").GetString().Should().Be("matched");
        (await WebhookAsync("refund.processed", _razorpay.Made[0])).GetProperty("duplicate").GetBoolean().Should().BeTrue();
        (await ReadAsync()).GetProperty("refundedMinor").GetInt64().Should().Be(20_000);

        // A second partial refund of the same payment is a different event, although it names the same payment.
        _razorpay.Next = "processed";
        await AskAsync(5_000, 5_000);
        (await WebhookAsync("refund.processed", _razorpay.Made[1])).GetProperty("status").GetString().Should().Be("duplicate", "the answer settled it");
        (await ReadAsync()).GetProperty("refundedMinor").GetInt64().Should().Be(25_000);
        (await FailedPaymentsAsync()).Should().Be(0);
    }

    [Fact]
    public async Task A_refusal_is_told_in_razorpays_words_and_can_be_tried_again()
    {
        _razorpay.Next = "refused";
        var refused = await AskAsync(10_000, 0);
        refused.Body.GetProperty("status").GetString().Should().Be("failed");
        refused.Body.GetProperty("failureReason").GetString().Should().Be("Your account does not have enough balance.");
        (await ReadAsync()).GetProperty("refundedMinor").GetInt64().Should().Be(0);
        _razorpay.Next = "processed";
        (await AskAsync(10_000, 0)).Body.GetProperty("status").GetString().Should().Be("processed");
    }

    [Fact]
    public async Task A_lost_answer_is_looked_up_and_an_unsent_refund_is_sent_later()
    {
        _razorpay.Next = "lost";
        (await AskAsync(10_000, 0)).Body.GetProperty("status").GetString().Should().Be("pending");
        _razorpay.Next = "processed";
        (await CheckAsync()).Should().Be(1);
        _razorpay.Asked.Should().Be(1, "the money must not be sent twice");
        (await ReadAsync()).GetProperty("refundedMinor").GetInt64().Should().Be(10_000);
        (await CheckAsync()).Should().Be(0);

        _razorpay.Next = "unreachable";
        (await AskAsync(5_000, 5_000)).Body.GetProperty("status").GetString().Should().Be("pending");
        var stillDown = CheckAsync;
        await stillDown.Should().ThrowAsync<InvalidOperationException>();
        _razorpay.Next = "processed";
        (await CheckAsync()).Should().Be(1);
        (await ReadAsync()).GetProperty("refundedMinor").GetInt64().Should().Be(15_000);
        _razorpay.Made.Should().HaveCount(2);
    }

    [Fact]
    public async Task A_refund_razorpay_could_not_complete_reaches_the_owner_once()
    {
        _razorpay.Next = "pending";
        await AskAsync(10_000, 0);
        _razorpay.Made[0]["status"] = "failed";
        (await CheckAsync()).Should().Be(1);
        await WebhookAsync("refund.failed", _razorpay.Made[0]);
        (await ReadAsync()).GetProperty("refundRequests")[0].GetProperty("status").GetString().Should().Be("failed");
        (await FailedPaymentsAsync()).Should().Be(1);
    }

    [Fact]
    public async Task Money_that_no_longer_fits_or_was_refunded_elsewhere_is_left_to_the_owner()
    {
        _razorpay.Next = "refused";
        var id = (await AskAsync(80_000, 70_000)).Body.GetProperty("id").GetString()!;
        (await AskAsync(80_000, 70_000, throughProvider: false)).Status.Should().Be(HttpStatusCode.Created);
        var late = await WebhookAsync("refund.processed", FakeRefunds.Refund("rfnd_late" + _payment[^6..], 80_000, id, "processed"));
        late.GetProperty("status").GetString().Should().Be("unmatched");
        late.GetProperty("paymentId").GetString().Should().Be(_payment);
        var after = await ReadAsync();
        after.GetProperty("refundedMinor").GetInt64().Should().Be(80_000);
        after.GetProperty("refundRequests")[0].GetProperty("status").GetString().Should().Be("review");

        var outside = await WebhookAsync("refund.processed", FakeRefunds.Refund("rfnd_out" + _payment[^6..], 1_000, null, "processed"));
        outside.GetProperty("status").GetString().Should().Be("unmatched");
        outside.GetProperty("paymentId").GetString().Should().Be(_payment);
        (await FailedPaymentsAsync()).Should().Be(2);
    }

    [Fact]
    public async Task Only_a_refund_that_is_allowed_is_asked_for()
    {
        (await AskAsync(200_000, 90_000)).Body.GetProperty("type").GetString().Should().EndWith("refund-exceeds-payment");
        (await AskAsync(50_000, 0)).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        await database.ExecuteAsync("UPDATE forge.payments SET method='cash' WHERE id=@p", ("p", _payment));
        var cash = await AskAsync(10_000, 0);
        cash.Body.GetProperty("detail").GetString().Should().Be("Only a payment made through Razorpay can be refunded through Razorpay.");
        (await ReadAsync()).GetProperty("canRefundOnline").GetBoolean().Should().BeFalse();
        await database.ExecuteAsync("UPDATE forge.payments SET method='razorpay' WHERE id=@p", ("p", _payment));
        await database.ExecuteAsync("UPDATE forge.provider_connectors SET enabled=false WHERE branch_id=@b", ("b", _owner.BranchId));
        (await AskAsync(10_000, 0)).Body.GetProperty("type").GetString().Should().EndWith("online-payments-not-connected");
        _razorpay.Asked.Should().Be(0);
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.payment_refund_requests WHERE payment_id=@p", null, ("p", _payment))).Should().Be(0);
    }

    private Task<Reply> AskAsync(long amountMinor, long fromInvoice, bool throughProvider = true, string? key = null) =>
        SendAsync(
            HttpMethod.Post,
            $"/api/v1/payments/{_payment}/refunds",
            JsonSerializer.Serialize(new
            {
                amountMinor,
                reason = "Moved away",
                deallocations = fromInvoice == 0 ? [] : new[] { new { invoiceId = _invoice, amountMinor = fromInvoice } },
                currentPassword = FakePasswordVerifier.Password,
                throughProvider,
            }),
            key ?? Guid.NewGuid().ToString("N"));

    private async Task<JsonElement> ReadAsync() => (await SendAsync(HttpMethod.Get, $"/api/v1/payments/{_payment}")).Body;

    private async Task<int> FailedPaymentsAsync() =>
        (await SendAsync(HttpMethod.Get, "/api/v1/alerts")).Body.GetProperty("failedPayments").GetProperty("count").GetInt32();

    private async Task<int> CheckAsync()
    {
        await database.ExecuteAsync(
            "UPDATE forge.payment_refund_requests SET last_checked_at=now()-interval '5 minutes' WHERE branch_id=@b", ("b", _owner.BranchId));
        await using var scope = await _factory.Services.CreateSystemScopeAsync();
        return await scope.ServiceProvider.GetRequiredService<ProviderRefunds>().CheckPendingAsync(_owner.BranchId, CancellationToken.None);
    }

    private async Task<JsonElement> WebhookAsync(string eventName, JsonObject refund)
    {
        var payload = new JsonObject
        {
            ["event"] = eventName,
            ["payload"] = new JsonObject
            {
                ["refund"] = new JsonObject { ["entity"] = refund.DeepClone() },
                ["payment"] = new JsonObject
                {
                    ["entity"] = new JsonObject { ["id"] = Reference, ["amount"] = 100_000, ["currency"] = "INR", ["status"] = "captured" },
                },
            },
        }.ToJsonString();
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/webhooks/payments/{_owner.BranchId}");
        request.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        request.Headers.TryAddWithoutValidation(
            "X-Razorpay-Signature", Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(WebhookSecret), Encoding.UTF8.GetBytes(payload))));
        using var response = await _client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();
    }

    private sealed record Reply(HttpStatusCode Status, JsonElement Body);

    private async Task<Reply> SendAsync(HttpMethod method, string path, string? json = null, string? idempotencyKey = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (method == HttpMethod.Get)
        {
            request.WithSession(_owner.RawToken);
        }
        else
        {
            request.WithSessionAndCsrf(_owner.RawToken).Json(json ?? "{}");
        }

        if (idempotencyKey is not null)
        {
            request.Headers.TryAddWithoutValidation("Idempotency-Key", idempotencyKey);
        }

        using var response = await _client.SendAsync(request);
        return new Reply(response.StatusCode, JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone());
    }

    /// <summary>In-memory Razorpay refunds, answering like the documented API. Never touches the network.</summary>
    private sealed class FakeRefunds : HttpMessageHandler
    {
        public List<JsonObject> Made { get; } = [];

        public int Asked { get; private set; }

        /// <summary>processed or pending; "refused" and "unreachable" make none, "lost" makes it but never answers.</summary>
        public string Next { get; set; } = "processed";

        public static JsonObject Refund(string id, long amount, string? receipt, string status) =>
            new() { ["id"] = id, ["amount"] = amount, ["currency"] = "INR", ["receipt"] = receipt, ["status"] = status };

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            request.RequestUri!.Host.Should().Be("api.razorpay.com");
            if (!request.RequestUri.AbsolutePath.EndsWith("/refund", StringComparison.Ordinal))
            {
                return Json(HttpStatusCode.OK, new JsonObject { ["items"] = new JsonArray([.. Made.Select(r => r.DeepClone())]) });
            }

            Asked++;
            var body = JsonNode.Parse(await request.Content!.ReadAsStringAsync(cancellationToken))!.AsObject();
            body.Select(p => p.Key).Should().BeEquivalentTo("amount", "speed", "receipt");
            var receipt = body["receipt"]!.GetValue<string>();
            request.Headers.GetValues("X-Refund-Idempotency").Should().Equal(receipt);
            if (Next == "unreachable")
            {
                throw new HttpRequestException("No route.");
            }

            if (Next == "refused")
            {
                return Json(HttpStatusCode.BadRequest, new JsonObject { ["error"] = new JsonObject { ["description"] = "Your account does not have enough balance." } });
            }

            var refund = Made.Find(r => r["receipt"]!.GetValue<string>() == receipt);
            if (refund is null)
            {
                refund = Refund("rfnd_" + Guid.NewGuid().ToString("N"), body["amount"]!.GetValue<long>(), receipt, Next == "pending" ? "pending" : "processed");
                Made.Add(refund);
            }

            return Next == "lost" ? throw new HttpRequestException("The connection was closed.") : Json(HttpStatusCode.OK, refund.DeepClone());
        }

        private static HttpResponseMessage Json(HttpStatusCode status, JsonNode body) =>
            new(status) { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
    }
}
