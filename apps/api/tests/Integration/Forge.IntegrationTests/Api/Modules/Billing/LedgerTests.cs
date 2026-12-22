using System.Net;
using System.Text.Json;
using Forge.Infrastructure.Security.Supabase;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules.Billing;

/// <summary>billing.ts served by Forge.Modules.Billing: invoices, payments, allocations and refunds.</summary>
[Collection(ApiCollection.Name)]
public sealed class LedgerTests(ApiDatabase database) : IAsyncLifetime
{
    private static string Phone() => "+9198" + Random.Shared.Next(10_000_000, 99_999_999).ToString(System.Globalization.CultureInfo.InvariantCulture);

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
        HttpMethod method, string path, string token, string? json = null, string? idempotencyKey = null, string? ifMatch = null)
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

        var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone(), response);
    }

    private static string Key() => Guid.NewGuid().ToString("N");

    private static string Detail(JsonElement body) => body.GetProperty("detail").GetString()!;

    private static string Code(JsonElement body) => body.GetProperty("type").GetString()!.Split('/')[^1];

    private async Task<string> MemberAsync(string token, string name = "Pay") =>
        (await SendAsync(HttpMethod.Post, "/api/v1/members", token, $$"""{"firstName":"{{name}}","lastName":"Er","phone":"{{Phone()}}","email":"t@example.com"}""")).Body.GetProperty("id").GetString()!;

    private async Task<JsonElement> InvoiceAsync(string token, string memberId, long amount, string dueDate) =>
        (await SendAsync(
            HttpMethod.Post, "/api/v1/invoices", token,
            $$"""{"memberId":"{{memberId}}","dueDate":"{{dueDate}}","lines":[{"description":"Item","quantity":1,"unitPriceMinor":{{amount}}}]}""")).Body;

    private async Task<string> StatusAsync(string invoiceId) =>
        (await database.ScalarAsync<string>("SELECT status FROM forge.invoices WHERE id=@i", null, ("i", invoiceId)))!;

    [Fact]
    public async Task Invoices_are_created_listed_read_and_voided_like_the_bff()
    {
        var (owner, _, _) = await database.CreateSessionAsync();
        var memberId = await MemberAsync(owner);

        Detail((await SendAsync(HttpMethod.Post, "/api/v1/invoices", owner, $$"""{"memberId":"{{memberId}}","lines":[]}""")).Body)
            .Should().Be("Invoice requires at least one valid line item.");
        Detail((await SendAsync(
                HttpMethod.Post, "/api/v1/invoices", owner,
                $$"""{"memberId":"{{memberId}}","lines":[{"description":"X","quantity":0,"unitPriceMinor":5}]}""")).Body)
            .Should().Be("quantity must be a whole number between 1 and 2147483647.");
        Detail((await SendAsync(
                HttpMethod.Post, "/api/v1/invoices", owner,
                $$"""{"memberId":"{{memberId}}","lines":[{"description":"X","quantity":1,"unitPriceMinor":5,"planVersionId":"plv_elsewhere"}]}""")).Body)
            .Should().Be("Invoice line plan version is outside this branch.");

        var created = await SendAsync(
            HttpMethod.Post, "/api/v1/invoices", owner,
            $$"""{"memberId":"{{memberId}}","dueDate":"2030-01-10","lines":[{"description":"Towel","quantity":3,"unitPriceMinor":2500},{"description":"Locker","quantity":1,"unitPriceMinor":1000}]}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        var id = created.Body.GetProperty("id").GetString()!;
        created.Response.Headers.Location!.ToString().Should().Be($"/api/v1/invoices/{id}");
        created.Body.GetProperty("totalMinor").GetInt64().Should().Be(8500);
        created.Body.GetProperty("status").GetString().Should().Be("open");
        created.Body.GetProperty("number").GetString().Should().MatchRegex("^INV-\\d{4}-000001$");

        var key = Key();
        var body = $$"""{"memberId":"{{memberId}}","lines":[{"description":"Shake","quantity":1,"unitPriceMinor":300}]}""";
        var first = await SendAsync(HttpMethod.Post, "/api/v1/invoices", owner, body, key);
        var replay = await SendAsync(HttpMethod.Post, "/api/v1/invoices", owner, body, key);
        replay.Status.Should().Be(HttpStatusCode.Created);
        replay.Body.GetProperty("id").GetString().Should().Be(first.Body.GetProperty("id").GetString());

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/invoices/{id}", owner);
        detail.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        detail.Body.GetProperty("memberName").GetString().Should().Be("Pay Er");
        detail.Body.GetProperty("outstandingMinor").GetInt64().Should().Be(8500);
        detail.Body.GetProperty("voidReason").ValueKind.Should().Be(JsonValueKind.Null);
        detail.Body.GetProperty("lines").EnumerateArray().Select(l => l.GetProperty("amountMinor").GetInt64()).Should().BeEquivalentTo([7500L, 1000L]);

        var (trainer, _, _) = await database.CreateSessionAsync("trainer");
        Detail((await SendAsync(HttpMethod.Get, $"/api/v1/invoices/{id}", trainer)).Body).Should().Be("Trainers cannot access invoices.");
        var (other, _, _) = await database.CreateSessionAsync();
        (await SendAsync(HttpMethod.Get, $"/api/v1/invoices/{id}", other)).Status.Should().Be(HttpStatusCode.NotFound);

        var page = await SendAsync(HttpMethod.Get, "/api/v1/invoices?status=outstanding&limit=1", owner);
        page.Body.GetProperty("items").GetArrayLength().Should().Be(1);
        var cursor = page.Body.GetProperty("nextCursor").GetString()!;
        var next = await SendAsync(HttpMethod.Get, $"/api/v1/invoices?status=outstanding&limit=1&cursor={Uri.EscapeDataString(cursor)}", owner);
        next.Body.GetProperty("items").GetArrayLength().Should().Be(1);
        next.Body.GetProperty("nextCursor").ValueKind.Should().Be(JsonValueKind.Null);
        (await SendAsync(HttpMethod.Get, $"/api/v1/invoices?status=open&limit=1&cursor={Uri.EscapeDataString(cursor)}", owner)).Status
            .Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Get, "/api/v1/invoices?from=2020-13-01", owner)).Status.Should().Be(HttpStatusCode.UnprocessableEntity);

        var (desk, _, _) = await database.CreateSessionAsync("reception");
        (await SendAsync(HttpMethod.Post, $"/api/v1/invoices/{id}/void", desk, """{"reason":"dup"}""")).Status.Should().Be(HttpStatusCode.Forbidden);
        (await SendAsync(HttpMethod.Post, $"/api/v1/invoices/{id}/void", owner, """{"reason":"duplicate"}""")).Status.Should().Be((HttpStatusCode)428);
        (await SendAsync(HttpMethod.Post, $"/api/v1/invoices/{id}/void", owner, """{"reason":"duplicate"}""", ifMatch: "\"7\"")).Status
            .Should().Be(HttpStatusCode.PreconditionFailed);
        var voided = await SendAsync(HttpMethod.Post, $"/api/v1/invoices/{id}/void", owner, """{"reason":"duplicate"}""", ifMatch: "\"1\"");
        voided.Body.GetProperty("status").GetString().Should().Be("void");
        voided.Body.GetProperty("voidReason").GetString().Should().Be("duplicate");
        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/invoices/{id}/void", owner, """{"reason":"again"}""", ifMatch: "\"2\"")).Body).Should().Be("Invoice is already void.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/invoices/inv_missing/void", owner, """{"reason":"x"}""")).Body).Should().Be("Invoice not found.");
        (await SendAsync(HttpMethod.Get, $"/api/v1/invoices/{id}", owner)).Body.GetProperty("outstandingMinor").GetInt64().Should().Be(0);
    }

    [Fact]
    public async Task Payments_auto_allocate_oldest_due_first_and_refunds_deallocate()
    {
        var authUserId = Guid.NewGuid();
        var (owner, _, _) = await database.CreateSessionAsync(authUserId: authUserId);
        _passwords.Accept(FakePasswordVerifier.Password, authUserId);
        var memberId = await MemberAsync(owner);
        var later = (await InvoiceAsync(owner, memberId, 4000, "2030-02-01")).GetProperty("id").GetString()!;
        var sooner = (await InvoiceAsync(owner, memberId, 3000, "2030-01-01")).GetProperty("id").GetString()!;

        var noKey = await SendAsync(HttpMethod.Post, "/api/v1/payments", owner, $$"""{"memberId":"{{memberId}}","amountMinor":5000,"currency":"INR","method":"cash"}""");
        noKey.Status.Should().Be(HttpStatusCode.BadRequest);
        Detail((await SendAsync(
                HttpMethod.Post, "/api/v1/payments", owner, $$"""{"memberId":"{{memberId}}","amountMinor":5000,"currency":"IN1","method":"cash"}""", Key())).Body)
            .Should().Be("Invalid currency.");

        var recorded = await SendAsync(
            HttpMethod.Post, "/api/v1/payments", owner, $$"""{"memberId":"{{memberId}}","amountMinor":9000,"currency":"inr","method":"upi_manual"}""", Key());
        recorded.Status.Should().Be(HttpStatusCode.Created);
        var payment = recorded.Body.GetProperty("payment");
        var paymentId = payment.GetProperty("id").GetString()!;
        recorded.Response.Headers.Location!.ToString().Should().Be($"/api/v1/payments/{paymentId}");
        payment.GetProperty("currency").GetString().Should().Be("INR");
        payment.GetProperty("netAllocatedMinor").GetInt64().Should().Be(7000);
        payment.GetProperty("unallocatedMinor").GetInt64().Should().Be(2000);
        var allocations = recorded.Body.GetProperty("allocations").EnumerateArray().ToList();
        allocations.Select(a => a.GetProperty("invoiceId").GetString()).Should().Equal(sooner, later);
        allocations.Select(a => a.GetProperty("amountMinor").GetInt64()).Should().Equal(3000, 4000);
        (await StatusAsync(sooner)).Should().Be("paid");
        (await StatusAsync(later)).Should().Be("paid");

        Code((await SendAsync(HttpMethod.Post, $"/api/v1/invoices/{later}/void", owner, """{"reason":"x"}""", ifMatch: "\"1\"")).Body)
            .Should().Be("invoice-has-allocations");

        var extra = (await InvoiceAsync(owner, memberId, 5000, "2030-03-01")).GetProperty("id").GetString()!;
        var tooMuch = await SendAsync(
            HttpMethod.Post, $"/api/v1/payments/{paymentId}/allocate", owner, $$"""{"allocations":[{"invoiceId":"{{extra}}","amountMinor":2500}]}""", Key());
        Code(tooMuch.Body).Should().Be("insufficient-unallocated");
        var allocated = await SendAsync(
            HttpMethod.Post, $"/api/v1/payments/{paymentId}/allocate", owner, $$"""{"allocations":[{"invoiceId":"{{extra}}","amountMinor":2000}]}""", Key());
        allocated.Status.Should().Be(HttpStatusCode.OK);
        allocated.Response.Headers.Location.Should().BeNull();
        allocated.Body.GetProperty("unallocatedMinor").GetInt64().Should().Be(0);
        (await StatusAsync(extra)).Should().Be("partially_paid");
        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/payments/{paymentId}/allocate", owner, """{"allocations":[]}""", Key())).Body)
            .Should().Be("At least one positive allocation is required.");

        var (desk, _, _) = await database.CreateSessionAsync("reception");
        (await SendAsync(HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", desk, """{"amountMinor":1,"reason":"x"}""", Key())).Status
            .Should().Be(HttpStatusCode.Forbidden);
        var noStepUp = await SendAsync(HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", owner, """{"amountMinor":1,"reason":"x"}""", Key());
        Code(noStepUp.Body).Should().Be("step-up-required");
        Code((await SendAsync(HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", owner, """{"amountMinor":9001,"reason":"x","currentPassword":"correct horse"}""", Key())).Body)
            .Should().Be("refund-exceeds-payment");
        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", owner, """{"amountMinor":1000,"reason":"x","currentPassword":"correct horse"}""", Key())).Body)
            .Should().Be("Deallocation sum must equal the portion of the refund exceeding unallocated credit.");
        Detail((await SendAsync(
                HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", owner,
                $$"""{"amountMinor":2500,"reason":"x","currentPassword":"correct horse","deallocations":[{"invoiceId":"{{extra}}","amountMinor":2500}]}""", Key())).Body)
            .Should().Be("Deallocation exceeds the net amount allocated to an invoice from this payment.");

        var refund = await SendAsync(
            HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", owner,
            $$"""{"amountMinor":1500,"reason":"Changed plan","currentPassword":"correct horse","deallocations":[{"invoiceId":"{{later}}","amountMinor":1500}]}""", Key());
        refund.Status.Should().Be(HttpStatusCode.Created);
        refund.Body.GetProperty("refund").GetProperty("amountMinor").GetInt64().Should().Be(1500);
        refund.Body.GetProperty("negativeAllocations")[0].GetProperty("amountMinor").GetInt64().Should().Be(-1500);
        refund.Body.GetProperty("remainingRefundableMinor").GetInt64().Should().Be(7500);
        refund.Body.GetProperty("unallocatedMinor").GetInt64().Should().Be(0);
        (await StatusAsync(later)).Should().Be("partially_paid");

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/payments/{paymentId}", owner);
        detail.Body.GetProperty("refundedMinor").GetInt64().Should().Be(1500);
        detail.Body.GetProperty("netAllocatedMinor").GetInt64().Should().Be(7500);
        detail.Body.GetProperty("allocations").GetArrayLength().Should().Be(4);
        detail.Body.GetProperty("refunds")[0].GetProperty("reason").GetString().Should().Be("Changed plan");
        detail.Body.GetProperty("disclaimer").GetString().Should().Be("Recorded manually. Not verified by a bank or payment provider.");

        var list = await SendAsync(HttpMethod.Get, $"/api/v1/payments?memberId={memberId}", owner);
        list.Body.GetProperty("items")[0].GetProperty("id").GetString().Should().Be(paymentId);
        (await SendAsync(HttpMethod.Get, "/api/v1/payments/pay_missing", owner)).Status.Should().Be(HttpStatusCode.NotFound);
        (await database.ScalarAsync<string>("SELECT action FROM forge.audit_events WHERE entity_id=@r", null, ("r", refund.Body.GetProperty("refund").GetProperty("id").GetString())))
            .Should().Be("payment.refunded");
    }

    [Fact]
    public async Task Payments_must_use_the_branch_currency_and_cannot_be_future_dated()
    {
        var (owner, _, _) = await database.CreateSessionAsync();
        var memberId = await MemberAsync(owner);
        var foreign = await SendAsync(
            HttpMethod.Post, "/api/v1/payments", owner, $$"""{"memberId":"{{memberId}}","amountMinor":100,"currency":"USD","method":"cash"}""", Key());
        Detail(foreign.Body).Should().Be("Payment currency must match the branch currency.");
        var future = await SendAsync(
            HttpMethod.Post, "/api/v1/payments", owner,
            $$"""{"memberId":"{{memberId}}","amountMinor":100,"currency":"INR","method":"cash","receivedAt":"2999-01-01T00:00:00.000Z"}""", Key());
        Detail(future.Body).Should().Be("receivedAt cannot be in the future.");
        (await SendAsync(HttpMethod.Post, "/api/v1/payments", owner, $$"""{"memberId":"{{memberId}}","amountMinor":100,"currency":"inr","method":"cash"}""", Key()))
            .Status.Should().Be(HttpStatusCode.Created);
    }

    [Fact]
    public async Task Explicit_allocations_are_checked_when_recording()
    {
        var (owner, _, _) = await database.CreateSessionAsync();
        var memberId = await MemberAsync(owner);
        var invoice = (await InvoiceAsync(owner, memberId, 1000, "2030-01-01")).GetProperty("id").GetString()!;
        var otherMember = await MemberAsync(owner, "Other");

        Detail((await SendAsync(
                HttpMethod.Post, "/api/v1/payments", owner,
                $$"""{"memberId":"{{memberId}}","amountMinor":5000,"currency":"INR","method":"cash","allocations":[{"invoiceId":"{{invoice}}","amountMinor":1500}]}""",
                Key())).Body)
            .Should().Be("Allocation exceeds invoice outstanding balance.");
        Detail((await SendAsync(
                HttpMethod.Post, "/api/v1/payments", owner,
                $$"""{"memberId":"{{otherMember}}","amountMinor":5000,"currency":"INR","method":"cash","allocations":[{"invoiceId":"{{invoice}}","amountMinor":500}]}""",
                Key())).Body)
            .Should().Be("Allocation invoice must belong to the same member and currency and be payable.");
        Detail((await SendAsync(
                HttpMethod.Post, "/api/v1/payments", owner,
                $$"""{"memberId":"{{memberId}}","amountMinor":5000,"currency":"INR","method":"cash","allocations":[{"invoiceId":"inv_missing","amountMinor":500}]}""",
                Key())).Body)
            .Should().Be("Invoice not found.");

        var ok = await SendAsync(
            HttpMethod.Post, "/api/v1/payments", owner,
            $$"""{"memberId":"{{memberId}}","amountMinor":600,"currency":"INR","method":"cash","receivedAt":"2026-01-02T10:00:00+05:30","allocations":[{"invoiceId":"{{invoice}}","amountMinor":600}]}""",
            Key());
        ok.Status.Should().Be(HttpStatusCode.Created);
        ok.Body.GetProperty("payment").GetProperty("unallocatedMinor").GetInt64().Should().Be(0);
        (await StatusAsync(invoice)).Should().Be("partially_paid");
        var listed = await SendAsync(HttpMethod.Get, "/api/v1/payments?from=2026-01-02&to=2026-01-02", owner);
        listed.Body.GetProperty("items")[0].GetProperty("receivedAt").GetString().Should().Be("2026-01-02T04:30:00.000Z");
    }
}
