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

    /// <summary>An open invoice with one line per amount. Sales and enrolments raise them; there is no operation for a loose one.</summary>
    private async Task<string> InvoiceAsync(string memberId, string dueDate, params long[] amounts)
    {
        var id = "inv_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.invoices (id,branch_id,member_id,number,issue_date,due_date,status,total_minor,currency,version,created_by,created_at)
            SELECT @i,m.branch_id,m.id,@i,current_date,@d::date,'open',@t,'INR',1,'seed',now() FROM forge.members m WHERE m.id=@m
            """,
            ("i", id), ("m", memberId), ("d", dueDate), ("t", amounts.Sum()));
        foreach (var amount in amounts)
        {
            await database.ExecuteAsync(
                "INSERT INTO forge.invoice_lines (id,invoice_id,description,quantity,unit_price_minor,amount_minor) VALUES (@l,@i,'Item',1,@a,@a)",
                ("l", "invl_" + Guid.NewGuid().ToString("N")), ("i", id), ("a", amount));
        }

        return id;
    }

    private async Task<string> StatusAsync(string invoiceId) =>
        (await database.ScalarAsync<string>("SELECT status FROM forge.invoices WHERE id=@i", null, ("i", invoiceId)))!;

    [Fact]
    public async Task Invoice_detail_lists_the_payments_applied_to_it_oldest_first()
    {
        var (owner, _, _) = await database.CreateSessionAsync();
        var memberId = await MemberAsync(owner);
        var invoiceId = await InvoiceAsync(memberId, "2030-01-10", 6000);
        var empty = await SendAsync(HttpMethod.Get, $"/api/v1/invoices/{invoiceId}", owner);
        empty.Body.GetProperty("payments").GetArrayLength().Should().Be(0);
        empty.Body.GetProperty("discount").ValueKind.Should().Be(JsonValueKind.Null);

        var upi = await SendAsync(
            HttpMethod.Post,
            "/api/v1/payments",
            owner,
            $$"""{"memberId":"{{memberId}}","amountMinor":2500,"currency":"INR","method":"upi_manual","externalReference":"UTR123","allocations":[{"invoiceId":"{{invoiceId}}","amountMinor":2500}]}""",
            Key());
        upi.Status.Should().Be(HttpStatusCode.Created);
        var cash = await SendAsync(
            HttpMethod.Post, "/api/v1/payments", owner, $$"""{"memberId":"{{memberId}}","amountMinor":1000,"currency":"INR","method":"cash"}""", Key());
        cash.Status.Should().Be(HttpStatusCode.Created);

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/invoices/{invoiceId}", owner);
        var payments = detail.Body.GetProperty("payments").EnumerateArray().ToList();
        payments.Select(p => p.GetProperty("paymentId").GetString())
            .Should().Equal(upi.Body.GetProperty("payment").GetProperty("id").GetString(), cash.Body.GetProperty("payment").GetProperty("id").GetString());
        payments.Select(p => p.GetProperty("method").GetString()).Should().Equal("upi_manual", "cash");
        payments.Select(p => p.GetProperty("allocatedMinor").GetInt64()).Should().Equal(2500L, 1000L);
        payments[0].GetProperty("externalReference").GetString().Should().Be("UTR123");
        payments[1].GetProperty("externalReference").ValueKind.Should().Be(JsonValueKind.Null);
        payments[0].GetProperty("receivedAt").GetString().Should().MatchRegex(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$");
        detail.Body.GetProperty("outstandingMinor").GetInt64().Should().Be(2500);
    }

    [Fact]
    public async Task Invoices_are_listed_read_and_voided_like_the_bff()
    {
        var (owner, _, _) = await database.CreateSessionAsync();
        var memberId = await MemberAsync(owner);

        var id = await InvoiceAsync(memberId, "2030-01-10", 7500, 1000);
        await InvoiceAsync(memberId, "2030-01-11", 300);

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
        var later = await InvoiceAsync(memberId, "2030-02-01", 4000);
        var sooner = await InvoiceAsync(memberId, "2030-01-01", 3000);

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

        var (desk, _, _) = await database.CreateSessionAsync("reception");
        (await SendAsync(HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", desk, """{"amountMinor":1,"reason":"x"}""", Key())).Status
            .Should().Be(HttpStatusCode.Forbidden);
        var noStepUp = await SendAsync(HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", owner, """{"amountMinor":1,"reason":"x"}""", Key());
        Code(noStepUp.Body).Should().Be("step-up-required");
        Code((await SendAsync(HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", owner, """{"amountMinor":9001,"reason":"x","currentPassword":"correct horse"}""", Key())).Body)
            .Should().Be("refund-exceeds-payment");
        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", owner, """{"amountMinor":3000,"reason":"x","currentPassword":"correct horse"}""", Key())).Body)
            .Should().Be("Deallocation sum must equal the portion of the refund exceeding unallocated credit.");
        Detail((await SendAsync(
                HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", owner,
                $$"""{"amountMinor":5500,"reason":"x","currentPassword":"correct horse","deallocations":[{"invoiceId":"{{sooner}}","amountMinor":3500}]}""", Key())).Body)
            .Should().Be("Deallocation exceeds the net amount allocated to an invoice from this payment.");

        var refund = await SendAsync(
            HttpMethod.Post, $"/api/v1/payments/{paymentId}/refunds", owner,
            $$"""{"amountMinor":3500,"reason":"Changed plan","currentPassword":"correct horse","deallocations":[{"invoiceId":"{{later}}","amountMinor":1500}]}""", Key());
        refund.Status.Should().Be(HttpStatusCode.Created);
        refund.Body.GetProperty("refund").GetProperty("amountMinor").GetInt64().Should().Be(3500, "2000 of it was unallocated credit");
        refund.Body.GetProperty("negativeAllocations")[0].GetProperty("amountMinor").GetInt64().Should().Be(-1500);
        refund.Body.GetProperty("remainingRefundableMinor").GetInt64().Should().Be(5500);
        refund.Body.GetProperty("unallocatedMinor").GetInt64().Should().Be(0);
        (await StatusAsync(later)).Should().Be("partially_paid");

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/payments/{paymentId}", owner);
        detail.Body.GetProperty("refundedMinor").GetInt64().Should().Be(3500);
        detail.Body.GetProperty("netAllocatedMinor").GetInt64().Should().Be(5500);
        detail.Body.GetProperty("allocations").GetArrayLength().Should().Be(3);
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
        var invoice = await InvoiceAsync(memberId, "2030-01-01", 1000);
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
