using System.Collections.Concurrent;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Forge.Infrastructure.Outbound;
using Forge.Infrastructure.Security.Supabase;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules.Integrations;

/// <summary>
/// Pay now (online-payments.ts) against a faked Razorpay API on real PostgreSQL: connecting with API keys, one waiting link
/// per invoice, settling exactly once whether the screen or the webhook sees the payment first, stopping a link when the
/// desk is paid another way, and money that no longer fits the invoice.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class OnlinePaymentTests(ApiDatabase database) : IAsyncLifetime
{
    // Not real keys: fixed test values. Keep them obviously fake so secret scanners do not flag them.
    private const string KeyId = "rzp_test_notarealkey";
    private const string KeySecret = "not_a_real_key_secret";
    private const string WebhookSecret = "forge_integration_test_secret_not_real";
    private readonly FakePasswordVerifier _passwords = new();
    private readonly FakeRazorpay _razorpay = new();
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(
            database.RuntimeConnection,
            services: services =>
            {
                services.AddSingleton<IPasswordVerifier>(_passwords);
                services.AddHttpClient(OutboundHttp.ClientName).ConfigurePrimaryHttpMessageHandler(() => _razorpay);
            });
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task Keys_are_checked_with_razorpay_encrypted_and_never_returned()
    {
        var owner = await OwnerAsync();
        (await ConnectAsync(owner, """ "keyId":"live_123","keySecret":"not_a_real_key_secret" """)).Detail
            .Should().Be("Enter the Razorpay Key ID. It starts with rzp_live_ or rzp_test_.");
        (await ConnectAsync(owner, $""" "keyId":"{KeyId}" """)).Detail
            .Should().Be("Enter the Razorpay Key Secret that belongs to this Key ID.");
        var wrong = await ConnectAsync(owner, $""" "keyId":"{KeyId}","keySecret":"a_wrong_key_secret_000" """);
        wrong.Status.Should().Be(HttpStatusCode.Conflict);
        wrong.Type.Should().EndWith("payment-provider-keys-rejected");
        (await OnlinePaymentsAsync(owner)).Should().BeFalse();

        var saved = await ConnectAsync(owner);
        saved.Status.Should().Be(HttpStatusCode.OK, saved.Body.ToString());
        var item = saved.Body.GetProperty("item");
        item.GetProperty("keyId").GetString().Should().Be(KeyId);
        item.GetProperty("keySecretMask").GetString().Should().Be("••••cret");
        item.GetProperty("secretMask").ValueKind.Should().Be(JsonValueKind.Null, "the webhook is optional: the screen can confirm on its own");
        item.GetProperty("lastVerifiedAt").ValueKind.Should().Be(JsonValueKind.String);
        saved.Body.ToString().Should().NotContain(KeySecret);
        (await database.ScalarAsync<string>("SELECT api_key_ciphertext FROM forge.provider_connectors WHERE branch_id=@b", null, ("b", owner.BranchId)))
            .Should().NotContain(KeySecret);
        (await OnlinePaymentsAsync(owner)).Should().BeTrue();

        // Adding the webhook secret later keeps the keys.
        var webhook = await ConnectAsync(owner, $""" "secret":"{WebhookSecret}" """);
        webhook.Body.GetProperty("item").GetProperty("keyId").GetString().Should().Be(KeyId);
        (await OnlinePaymentsAsync(owner)).Should().BeTrue();
    }

    [Fact]
    public async Task Pay_now_makes_one_link_and_records_the_payment_once()
    {
        var owner = await OwnerAsync();
        var invoice = await InvoiceAsync(owner, 50_000);
        var refused = await PayAsync(owner, invoice, """{"amountMinor":50000}""");
        refused.Status.Should().Be(HttpStatusCode.Conflict);
        refused.Type.Should().EndWith("online-payments-not-connected");
        await ConnectAsync(owner);

        (await PayAsync(owner, invoice, """{"amountMinor":50001}""")).Detail.Should().Be("Allocation exceeds invoice outstanding balance.");
        (await PayAsync(owner, invoice, """{"amountMinor":99}""")).Detail.Should().Be("An online payment must be at least 1.00.");
        (await PayAsync(owner, "inv_missing", """{"amountMinor":100}""")).Status.Should().Be(HttpStatusCode.NotFound);

        var started = await PayAsync(owner, invoice, """{"amountMinor":50000}""");
        started.Status.Should().Be(HttpStatusCode.OK, started.Body.ToString());
        var id = started.Body.GetProperty("id").GetString()!;
        started.Body.GetProperty("status").GetString().Should().Be("open");
        started.Body.GetProperty("testMode").GetBoolean().Should().BeTrue();
        started.Body.GetProperty("payUrl").GetString().Should().StartWith("https://rzp.io/");
        var sent = _razorpay.Created.Should().ContainSingle().Subject;
        sent["reference_id"]!.GetValue<string>().Should().Be(id);
        sent["amount"]!.GetValue<long>().Should().Be(50_000);
        sent["notes"]!["forge_invoice_id"]!.GetValue<string>().Should().Be(invoice);
        sent.ContainsKey("customer").Should().BeFalse("no member details are sent to the provider");

        // A second desk gets the same link, and the invoice shows it.
        var again = await PayAsync(owner, invoice, """{"amountMinor":50000}""");
        again.Body.GetProperty("id").GetString().Should().Be(id);
        _razorpay.Created.Should().ContainSingle();
        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/invoices/{invoice}", owner.RawToken);
        detail.Body.GetProperty("onlinePayment").GetProperty("id").GetString().Should().Be(id);

        _razorpay.Pay(id, "pay_fakeOnce1");
        await AllowCheckAsync(id);
        var checks = await Task.WhenAll(PayAsync(owner, invoice, Check(id)), PayAsync(owner, invoice, Check(id)));
        checks.Should().OnlyContain(c => c.Status == HttpStatusCode.OK);
        var paid = await PayAsync(owner, invoice, Check(id));
        paid.Body.GetProperty("status").GetString().Should().Be("paid");
        paid.Body.GetProperty("payUrl").ValueKind.Should().Be(JsonValueKind.Null);
        var paymentId = paid.Body.GetProperty("paymentId").GetString()!;
        (await PaymentsAsync(invoice)).Should().Be(1);
        (await StatusAsync(invoice)).Should().Be("paid");
        var payment = await SendAsync(HttpMethod.Get, $"/api/v1/payments/{paymentId}", owner.RawToken);
        payment.Body.GetProperty("method").GetString().Should().Be("razorpay");
        payment.Body.GetProperty("disclaimer").GetString().Should().Be("Confirmed by Razorpay.");
        (await PayAsync(owner, invoice, """{"amountMinor":100}""")).Detail.Should().Be("This invoice has nothing left to pay.");
        (await SendAsync(HttpMethod.Get, $"/api/v1/invoices/{invoice}", owner.RawToken)).Body.GetProperty("onlinePayment").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task The_webhook_settles_a_link_and_earlier_events_leave_the_owner_alerts()
    {
        var owner = await OwnerAsync();
        await ConnectAsync(owner);
        (await ConnectAsync(owner, $""" "secret":"{WebhookSecret}" """)).Status.Should().Be(HttpStatusCode.OK);
        var invoice = await InvoiceAsync(owner, 30_000);
        var id = (await PayAsync(owner, invoice, """{"amountMinor":10000}""")).Body.GetProperty("id").GetString()!;

        // Razorpay's payment.captured of a link names no invoice; payment_link.paid carries our reference.
        var captured = await WebhookAsync(owner.BranchId, "payment.captured", "pay_fakeHook1", 10_000, null);
        captured.GetProperty("status").GetString().Should().Be("unmatched");
        var link = await WebhookAsync(owner.BranchId, "payment_link.paid", "pay_fakeHook1", 10_000, id);
        link.GetProperty("status").GetString().Should().Be("matched");
        link.GetProperty("invoiceId").GetString().Should().Be(invoice);
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.payment_webhook_events WHERE branch_id=@b AND reconciliation_status='unmatched'", null, ("b", owner.BranchId))).Should().Be(0);

        _razorpay.Pay(id, "pay_fakeHook1");
        await AllowCheckAsync(id);
        (await PayAsync(owner, invoice, Check(id))).Body.GetProperty("status").GetString().Should().Be("paid");
        (await PaymentsAsync(invoice)).Should().Be(1);
        (await StatusAsync(invoice)).Should().Be("partially_paid");
    }

    [Fact]
    public async Task Another_payment_a_void_or_a_new_amount_stops_the_old_link()
    {
        var owner = await OwnerAsync();
        await ConnectAsync(owner);
        var invoice = await InvoiceAsync(owner, 40_000);
        var first = (await PayAsync(owner, invoice, """{"amountMinor":40000}""")).Body.GetProperty("id").GetString()!;
        var second = (await PayAsync(owner, invoice, """{"amountMinor":20000}""")).Body.GetProperty("id").GetString()!;
        second.Should().NotBe(first);
        _razorpay.StatusOf(first).Should().Be("cancelled");
        _razorpay.StatusOf(second).Should().Be("created");

        // Cash that still leaves room keeps the link; cash that does not stops it.
        await CashAsync(owner, invoice, 10_000);
        _razorpay.StatusOf(second).Should().Be("created");
        await CashAsync(owner, invoice, 15_000);
        _razorpay.StatusOf(second).Should().Be("cancelled");
        (await RequestStatusAsync(second)).Should().Be("cancelled");

        var voided = await InvoiceAsync(owner, 5_000);
        var third = (await PayAsync(owner, voided, """{"amountMinor":5000}""")).Body.GetProperty("id").GetString()!;
        (await SendAsync(HttpMethod.Post, $"/api/v1/invoices/{voided}/void", owner.RawToken, """{"reason":"Entered twice"}""", ifMatch: "\"1\""))
            .Status.Should().Be(HttpStatusCode.OK);
        _razorpay.StatusOf(third).Should().Be("cancelled");

        var stopped = await InvoiceAsync(owner, 5_000);
        var fourth = (await PayAsync(owner, stopped, """{"amountMinor":5000}""")).Body.GetProperty("id").GetString()!;
        (await PayAsync(owner, stopped, $$"""{"requestId":"{{fourth}}","cancel":true}""")).Body.GetProperty("status").GetString().Should().Be("cancelled");
        _razorpay.StatusOf(fourth).Should().Be("cancelled");
    }

    [Fact]
    public async Task Money_that_no_longer_fits_goes_to_review_and_a_payment_made_while_cancelling_is_kept()
    {
        var owner = await OwnerAsync();
        await ConnectAsync(owner);
        var invoice = await InvoiceAsync(owner, 20_000);
        var id = (await PayAsync(owner, invoice, """{"amountMinor":20000}""")).Body.GetProperty("id").GetString()!;
        _razorpay.Pay(id, "pay_fakeLate1");
        await CashAsync(owner, invoice, 20_000);
        (await RequestStatusAsync(id)).Should().Be("review");
        (await PaymentsAsync(invoice)).Should().Be(1, "only the cash is in the ledger");
        (await database.ScalarAsync<string>(
            "SELECT reconciliation_status FROM forge.payment_webhook_events WHERE external_event_id=@e", null, ("e", "payment_link.checked:pay_fakeLate1"))).Should().Be("unmatched");

        var other = await InvoiceAsync(owner, 20_000);
        var link = (await PayAsync(owner, other, """{"amountMinor":20000}""")).Body.GetProperty("id").GetString()!;
        _razorpay.Pay(link, "pay_fakeRace1");
        var cancel = await PayAsync(owner, other, $$"""{"requestId":"{{link}}","cancel":true}""");
        cancel.Body.GetProperty("status").GetString().Should().Be("paid");
        (await StatusAsync(other)).Should().Be("paid");
    }

    [Fact]
    public async Task A_lost_answer_is_looked_up_and_refusals_and_outages_are_told_plainly()
    {
        var owner = await OwnerAsync();
        await ConnectAsync(owner);
        var invoice = await InvoiceAsync(owner, 20_000);
        _razorpay.LoseNextAnswer = true;
        var lost = await PayAsync(owner, invoice, """{"amountMinor":20000}""");
        lost.Status.Should().Be(HttpStatusCode.BadGateway);
        lost.Type.Should().EndWith("payment-provider-unavailable");
        var found = await PayAsync(owner, invoice, """{"amountMinor":20000}""");
        found.Body.GetProperty("payUrl").GetString().Should().StartWith("https://rzp.io/");
        _razorpay.Created.Should().ContainSingle("the link made before the answer was lost is used");

        var other = await InvoiceAsync(owner, 20_000);
        _razorpay.RefuseNext = "Payment links are not enabled for this account";
        var refused = await PayAsync(owner, other, """{"amountMinor":20000}""");
        refused.Status.Should().Be(HttpStatusCode.Conflict);
        refused.Detail.Should().Be("Razorpay refused the payment: Payment links are not enabled for this account");
        (await PayAsync(owner, other, """{"amountMinor":20000}""")).Status.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task A_member_pays_all_that_is_due_on_their_own_invoice_and_reaches_no_other()
    {
        var owner = await OwnerAsync();
        await ConnectAsync(owner);
        var own = await InvoiceAsync(owner, 50_000);
        var theirs = await InvoiceAsync(owner, 50_000);
        var small = await InvoiceAsync(owner, 50);
        var memberId = await database.ScalarAsync<string>("SELECT member_id FROM forge.invoices WHERE id=@i", null, ("i", own));
        await database.ExecuteAsync("UPDATE forge.invoices SET member_id=@m WHERE id=@i", ("m", memberId!), ("i", small));
        var member = await database.SeedSessionAsync(new SessionSeed { Role = "member", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        await database.ExecuteAsync("UPDATE forge.users SET member_id=@m WHERE id=@u", ("m", memberId!), ("u", member.UserId));

        // A link for part of it, made at the desk: the member cannot stop it, and paying in full replaces it.
        var part = (await PayAsync(owner, own, """{"amountMinor":20000}""")).Body.GetProperty("id").GetString()!;
        var stop = await PayAsync(member, own, $$"""{"requestId":"{{part}}","cancel":true}""");
        stop.Status.Should().Be(HttpStatusCode.Forbidden);
        stop.Detail.Should().Be("Only the front desk can stop an online payment.");
        var full = await PayAsync(member, own, """{"amountMinor":100}""");
        full.Status.Should().Be(HttpStatusCode.OK, full.Body.ToString());
        full.Body.GetProperty("amountMinor").GetInt64().Should().Be(50_000, "an amount the member sends is ignored");
        _razorpay.StatusOf(part).Should().Be("cancelled");
        var id = full.Body.GetProperty("id").GetString()!;
        (await PayAsync(owner, own, """{"amountMinor":50000}""")).Body.GetProperty("id").GetString().Should().Be(id, "the desk shares it");

        _razorpay.Pay(id, "pay_fakeMember1");
        await AllowCheckAsync(id);
        (await PayAsync(member, own, Check(id))).Body.GetProperty("status").GetString().Should().Be("paid");
        (await PaymentsAsync(own)).Should().Be(1);
        (await StatusAsync(own)).Should().Be("paid");

        var other = (await PayAsync(owner, theirs, """{"amountMinor":50000}""")).Body.GetProperty("id").GetString()!;
        foreach (var body in new[] { "{}", Check(other), $$"""{"requestId":"{{other}}","cancel":true}""" })
        {
            var refused = await PayAsync(member, theirs, body);
            refused.Status.Should().Be(HttpStatusCode.NotFound);
            refused.Detail.Should().Be("Invoice not found.");
        }

        _razorpay.StatusOf(other).Should().Be("created");
        (await PayAsync(member, small, "{}")).Detail.Should().Be("An online payment must be at least 1.00.");
    }

    private static string Check(string id) => $$"""{"requestId":"{{id}}"}""";

    private Task AllowCheckAsync(string id) =>
        database.ExecuteAsync("UPDATE forge.payment_requests SET last_checked_at=now()-interval '1 minute' WHERE id=@i", ("i", id));

    private Task<long> PaymentsAsync(string invoiceId) =>
        database.ScalarAsync<long>("SELECT count(DISTINCT payment_id) FROM forge.payment_allocations WHERE invoice_id=@i", null, ("i", invoiceId))!;

    private Task<string?> StatusAsync(string invoiceId) => database.ScalarAsync<string>("SELECT status FROM forge.invoices WHERE id=@i", null, ("i", invoiceId));

    private Task<string?> RequestStatusAsync(string id) => database.ScalarAsync<string>("SELECT status FROM forge.payment_requests WHERE id=@i", null, ("i", id));

    private async Task<SeededSession> OwnerAsync()
    {
        var authUserId = Guid.NewGuid();
        var owner = await database.SeedSessionAsync(new SessionSeed { AuthUserId = authUserId });
        _passwords.Accept(FakePasswordVerifier.Password, authUserId);
        return owner;
    }

    private Task<Reply> ConnectAsync(SeededSession owner, string? fields = null) =>
        SendAsync(
            HttpMethod.Put,
            "/api/v1/integrations/providers/payment",
            owner.RawToken,
            $$"""{"provider":"razorpay","enabled":true,"currentPassword":"{{FakePasswordVerifier.Password}}",{{fields ?? $"\"keyId\":\"{KeyId}\",\"keySecret\":\"{KeySecret}\""}}}""");

    private async Task<bool> OnlinePaymentsAsync(SeededSession owner) =>
        (await SendAsync(HttpMethod.Get, "/api/v1/branches", owner.RawToken)).Body.GetProperty("items").EnumerateArray()
            .Single(b => b.GetProperty("id").GetString() == owner.BranchId).GetProperty("onlinePayments").GetBoolean();

    private Task<Reply> PayAsync(SeededSession owner, string invoiceId, string json) =>
        SendAsync(HttpMethod.Post, $"/api/v1/invoices/{invoiceId}/online-payment", owner.RawToken, json);

    private async Task CashAsync(SeededSession owner, string invoiceId, long amountMinor)
    {
        var member = await database.ScalarAsync<string>("SELECT member_id FROM forge.invoices WHERE id=@i", null, ("i", invoiceId));
        var json = JsonSerializer.Serialize(new { memberId = member, amountMinor, currency = "INR", method = "cash", allocations = new[] { new { invoiceId, amountMinor } } });
        var reply = await SendAsync(HttpMethod.Post, "/api/v1/payments", owner.RawToken, json, idempotencyKey: Guid.NewGuid().ToString("N"));
        reply.Status.Should().Be(HttpStatusCode.Created, reply.Body.ToString());
    }

    private async Task<string> InvoiceAsync(SeededSession owner, long totalMinor)
    {
        var member = "mem_" + Guid.NewGuid().ToString("N");
        var invoice = "inv_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Pay','Member','+919876543210','pay@example.com',true,'active',1,now())
            """,
            ("m", member), ("b", owner.BranchId), ("code", "P" + Guid.NewGuid().ToString("N")[..10]));
        await database.ExecuteAsync(
            """
            INSERT INTO forge.invoices (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
            VALUES (@i,@b,@m,@n,current_date,current_date,'open',@t,'INR',1,@u,now())
            """,
            ("i", invoice), ("b", owner.BranchId), ("m", member), ("n", "INV-" + Guid.NewGuid().ToString("N")[..10]), ("t", totalMinor), ("u", owner.UserId));
        return invoice;
    }

    private async Task<JsonElement> WebhookAsync(string branchId, string eventName, string paymentRef, long amount, string? requestId)
    {
        var payment = new { entity = new { id = paymentRef, amount, currency = "INR", status = "captured", notes = Array.Empty<string>() } };
        var payload = JsonSerializer.Serialize(new
        {
            @event = eventName,
            payload = requestId is null
                ? (object)new { payment }
                : new { payment, payment_link = new { entity = new { id = "plink_" + requestId, reference_id = requestId } } },
        });
        using var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/webhooks/payments/{branchId}");
        request.Content = new StringContent(payload, Encoding.UTF8, "application/json");
        request.Headers.TryAddWithoutValidation(
            "X-Razorpay-Signature", Convert.ToHexStringLower(HMACSHA256.HashData(Encoding.UTF8.GetBytes(WebhookSecret), Encoding.UTF8.GetBytes(payload))));
        using var response = await _client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone();
    }

    private sealed record Reply(HttpStatusCode Status, JsonElement Body)
    {
        public string? Detail => Body.TryGetProperty("detail", out var detail) ? detail.GetString() : null;

        public string? Type => Body.TryGetProperty("type", out var type) ? type.GetString() : null;
    }

    private async Task<Reply> SendAsync(HttpMethod method, string path, string token, string? json = null, string? ifMatch = null, string? idempotencyKey = null)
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

        if (ifMatch is not null)
        {
            request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        }

        if (idempotencyKey is not null)
        {
            request.Headers.TryAddWithoutValidation("Idempotency-Key", idempotencyKey);
        }

        using var response = await _client.SendAsync(request);
        return new Reply(response.StatusCode, JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone());
    }

    /// <summary>In-memory Razorpay payment links, answering like the documented API. Never touches the network.</summary>
    private sealed class FakeRazorpay : HttpMessageHandler
    {
        private readonly ConcurrentDictionary<string, JsonObject> _links = new();

        public ConcurrentQueue<JsonObject> Created { get; } = new();

        public bool LoseNextAnswer { get; set; }

        public string? RefuseNext { get; set; }

        public string StatusOf(string reference) => _links["plink_" + reference]["status"]!.GetValue<string>();

        public void Pay(string reference, string paymentId)
        {
            var link = _links["plink_" + reference];
            link["status"] = "paid";
            link["payments"] = new JsonArray(new JsonObject { ["payment_id"] = paymentId, ["status"] = "captured", ["amount"] = link["amount"]!.GetValue<long>() });
        }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            request.RequestUri!.Host.Should().Be("api.razorpay.com");
            var expected = Convert.ToBase64String(Encoding.UTF8.GetBytes($"{KeyId}:{KeySecret}"));
            if (request.Headers.Authorization is not { Scheme: "Basic" } auth || auth.Parameter != expected)
            {
                return Json(HttpStatusCode.Unauthorized, Error("Authentication failed"));
            }

            var path = request.RequestUri.AbsolutePath;
            if (path == "/v1/payments")
            {
                return Json(HttpStatusCode.OK, new JsonObject { ["items"] = new JsonArray() });
            }

            if (path == "/v1/payment_links/" && request.Method == HttpMethod.Get)
            {
                var reference = request.RequestUri.Query.Split("reference_id=")[1];
                var found = _links.Values.Where(l => l["reference_id"]!.GetValue<string>() == reference).Select(l => l.DeepClone()).ToArray();
                return Json(HttpStatusCode.OK, new JsonObject { ["payment_links"] = new JsonArray(found) });
            }

            if (path == "/v1/payment_links/")
            {
                if (RefuseNext is { } refusal)
                {
                    RefuseNext = null;
                    return Json(HttpStatusCode.BadRequest, Error(refusal));
                }

                var body = JsonNode.Parse(await request.Content!.ReadAsStringAsync(cancellationToken))!.AsObject();
                Created.Enqueue(body);
                var link = body.DeepClone().AsObject();
                var id = "plink_" + body["reference_id"]!.GetValue<string>();
                link["id"] = id;
                link["status"] = "created";
                link["short_url"] = "https://rzp.io/i/" + id[^8..];
                link["payments"] = null;
                _links[id] = link;
                if (LoseNextAnswer)
                {
                    LoseNextAnswer = false;
                    throw new HttpRequestException("The connection was closed.");
                }

                return Json(HttpStatusCode.OK, link.DeepClone());
            }

            var parts = path.Split('/');
            var known = _links[parts[3]];
            if (parts.Length == 5)
            {
                if (known["status"]!.GetValue<string>() != "created")
                {
                    return Json(HttpStatusCode.BadRequest, Error("cannot cancel or expire an already paid/partially paid link"));
                }

                known["status"] = "cancelled";
            }

            return Json(HttpStatusCode.OK, known.DeepClone());
        }

        private static JsonObject Error(string description) =>
            new() { ["error"] = new JsonObject { ["code"] = "BAD_REQUEST_ERROR", ["description"] = description } };

        private static HttpResponseMessage Json(HttpStatusCode status, JsonNode body) =>
            new(status) { Content = new StringContent(body.ToJsonString(), Encoding.UTF8, "application/json") };
    }
}
