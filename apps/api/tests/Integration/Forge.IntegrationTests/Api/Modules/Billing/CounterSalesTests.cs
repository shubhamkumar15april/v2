using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Billing;

/// <summary>Product sales and sale prices of backoffice.ts, and the overdue reminder run of renewals.ts.</summary>
[Collection(ApiCollection.Name)]
public sealed class CounterSalesTests(ApiDatabase database) : ApiModuleTest(database)
{
    private async Task<string> SeedItemAsync(string branchId, string name, int onHand, long? price = null, string currency = "INR")
    {
        var id = NewId("itm");
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.inventory_items (id,branch_id,name,category,unit,reorder_threshold,supplier,unit_cost_minor,currency,version,created_at,sale_price_minor)
            VALUES (@i,@b,@n,'Drinks','pcs',0,'',1000,@c,1,now(),@p::bigint)
            """,
            ("i", id), ("b", branchId), ("n", name), ("c", currency), ("p", price));
        if (onHand != 0)
        {
            await Database.ExecuteAsync(
                "INSERT INTO forge.inventory_movements (id,branch_id,item_id,delta,reason,created_by,created_at) VALUES (@m,@b,@i,@d,'purchase','seed',now())",
                ("m", NewId("imv")), ("b", branchId), ("i", id), ("d", onHand));
        }

        return id;
    }

    [Fact]
    public async Task Sale_raises_an_invoice_and_moves_stock_once_per_key()
    {
        var owner = await Database.SeedSessionAsync();
        var desk = await ColleagueAsync(owner, "reception");
        var member = await SeedMemberAsync(owner.BranchId);
        var water = await SeedItemAsync(owner.BranchId, "Water", 5);
        var shake = await SeedItemAsync(owner.BranchId, "Shake", 2, 15000);
        string Sale(string lines) => $$"""{"memberId":"{{member}}","lines":[{{lines}}]}""";
        string Line(string item, int quantity) => $$"""{"itemId":"{{item}}","quantity":{{quantity}}}""";

        (await PostAsync("/sales", desk, Sale(""), NewId("k"))).Detail.Should().Be("A sale requires between 1 and 50 lines.");
        (await PostAsync("/sales", desk, Sale(Line(shake, 0)), NewId("k"))).Detail.Should().Be("quantity must be a whole number between 1 and 1000.");
        (await PostAsync("/sales", desk, Sale(Line(shake, 1)))).Detail.Should().Be("A valid Idempotency-Key header is required.");
        var notForSale = await PostAsync("/sales", desk, Sale(Line(water, 1)), NewId("k"));
        notForSale.Code.Should().Be("not-for-sale");
        notForSale.Detail.Should().Be("Water has no sale price.");

        var priced = await SendAsync(HttpMethod.Put, $"/inventory/{water}/sale-price", owner, """{"salePriceMinor":2000}""", ifMatch: "\"1\"");
        priced.Text("itemId").Should().Be(water);
        priced.Number("salePriceMinor").Should().Be(2000);
        priced.Response.Headers.ETag!.Tag.Should().Be("\"2\"");
        (await SendAsync(HttpMethod.Put, $"/inventory/{water}/sale-price", owner, """{"salePriceMinor":1}""")).Status.Should().Be((HttpStatusCode)428);
        (await SendAsync(HttpMethod.Put, $"/inventory/{water}/sale-price", owner, """{"salePriceMinor":1}""", ifMatch: "\"1\"")).Status
            .Should().Be(HttpStatusCode.PreconditionFailed, "someone else changed the price first");
        var tooMany = await PostAsync("/sales", desk, Sale(Line(shake, 2) + "," + Line(shake, 1)), NewId("k"));
        tooMany.Code.Should().Be("negative-stock");
        tooMany.Detail.Should().Be("Not enough Shake in stock.");

        var key = NewId("k");
        var body = Sale(Line(water, 2) + "," + Line(shake, 1) + "," + Line(water, 1));
        var sale = await PostAsync("/sales", desk, body, key);
        sale.Status.Should().Be(HttpStatusCode.Created);
        sale.Text("memberId").Should().Be(member);
        var invoice = sale.Body.GetProperty("invoice");
        invoice.GetProperty("totalMinor").GetInt64().Should().Be(21000);
        sale.Location.Should().Be($"/api/v1/invoices/{invoice.GetProperty("id").GetString()}");
        (await PostAsync("/sales", desk, body, key)).Replays(sale).Should().BeTrue();

        // A reprint says what the invoice was issued with, whatever the member or branch is called later.
        async Task<string> IssuedAsAsync() =>
            (await GetAsync($"/invoices/{invoice.GetProperty("id").GetString()}", desk)).Body.GetProperty("issuedAs").GetRawText();
        var issued = await IssuedAsAsync();
        await Database.ExecuteAsync("UPDATE forge.members SET last_name='Later' WHERE id=@m", ("m", member));
        await Database.ExecuteAsync("UPDATE forge.branches SET name='Later',address='Later' WHERE id=@b", ("b", owner.BranchId));
        (await IssuedAsAsync()).Should().Be(issued).And.NotContain("Later");

        var items = (await GetAsync("/inventory", desk)).Body.GetProperty("items").EnumerateArray().ToList();
        items.Select(i => (i.GetProperty("name").GetString(), i.GetProperty("onHand").GetInt64())).Should().Equal(("Shake", 1), ("Water", 2));
        items.Should().OnlyContain(i => i.GetProperty("salePriceMinor").GetInt64() > 0);
        (await CountAsync("forge.inventory_movements WHERE branch_id=@b AND reason='sale' AND note=@n", ("b", owner.BranchId), ("n", invoice.GetProperty("number").GetString())))
            .Should().Be(2);
        (await CountAsync("forge.audit_events WHERE branch_id=@b AND action='sale.created'", ("b", owner.BranchId))).Should().Be(1);
    }

    [Fact]
    public async Task Parallel_sales_never_oversell()
    {
        var owner = await Database.SeedSessionAsync();
        var member = await SeedMemberAsync(owner.BranchId);
        var item = await SeedItemAsync(owner.BranchId, "Bar", 3, 5000);
        var sales = await Task.WhenAll(Enumerable.Range(0, 5).Select(_ =>
            PostAsync("/sales", owner, $$"""{"memberId":"{{member}}","lines":[{"itemId":"{{item}}","quantity":1}]}""", NewId("k"))));
        sales.Count(s => s.Status == HttpStatusCode.Created).Should().Be(3);
        sales.Count(s => s.Status == HttpStatusCode.Conflict && s.Code == "negative-stock").Should().Be(2);
    }

    [Fact]
    public async Task Another_branch_cannot_sell_or_price_the_item()
    {
        var owner = await Database.SeedSessionAsync();
        var other = await Database.SeedSessionAsync();
        var item = await SeedItemAsync(owner.BranchId, "Towel", 5, 5000);
        var member = await SeedMemberAsync(other.BranchId);
        var sale = await PostAsync("/sales", other, $$"""{"memberId":"{{member}}","lines":[{"itemId":"{{item}}","quantity":1}]}""", NewId("k"));
        sale.Status.Should().Be(HttpStatusCode.NotFound);
        sale.Detail.Should().Be("Inventory item not found.");
        (await SendAsync(HttpMethod.Put, $"/inventory/{item}/sale-price", other, """{"salePriceMinor":1}""")).Status.Should().Be(HttpStatusCode.NotFound);
        (await GetAsync("/inventory", other)).Body.GetProperty("items").GetArrayLength().Should().Be(0);
        (await SendAsync(HttpMethod.Put, $"/inventory/{item}/sale-price", owner, """{"salePriceMinor":null}""", ifMatch: "\"1\""))
            .Body.GetProperty("salePriceMinor").ValueKind.Should().Be(JsonValueKind.Null);
    }

    [Fact]
    public async Task Overdue_reminders_queue_once_a_day_for_members_who_opted_in()
    {
        var owner = await Database.SeedSessionAsync();
        var optedIn = await SeedMemberAsync(owner.BranchId, "In", email: "in@example.com");
        var optedOut = await SeedMemberAsync(owner.BranchId, "Out", email: "out@example.com");
        await Database.ExecuteAsync(
            "INSERT INTO forge.messaging_consents (branch_id,member_id,sms_opt_in,email_opt_in,updated_by,updated_at) VALUES (@b,@m,true,true,'seed',now())",
            ("b", owner.BranchId), ("m", optedIn));
        var overdue = await SeedInvoiceAsync(owner.BranchId, optedIn, Day(-3), 7000);
        await SeedInvoiceAsync(owner.BranchId, optedIn, Day(0), 7000);
        await SeedInvoiceAsync(owner.BranchId, optedIn, Day(-3), 7000, "void");
        await SeedInvoiceAsync(owner.BranchId, optedOut, Day(-3), 7000);

        (await PostAsync("/billing/overdue-reminders", owner, """{"channel":"fax"}""")).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        var first = await PostAsync("/billing/overdue-reminders", owner, """{"channel":"email"}""");
        first.Status.Should().Be(HttpStatusCode.OK);
        first.Text("gymDay").Should().Be(Today);
        first.Text("channel").Should().Be("email");
        first.Number("queued").Should().Be(1);
        (await PostAsync("/billing/overdue-reminders", owner, """{"channel":"email"}""")).Number("queued").Should().Be(0);
        (await PostAsync("/billing/overdue-reminders", owner, """{"channel":"sms"}""")).Number("queued").Should().Be(1);
        (await PostAsync("/billing/overdue-reminders", owner, """{"channel":"whatsapp"}""")).Number("queued").Should().Be(0);

        (await Database.ScalarAsync<string>(
            "SELECT recipient||'|'||template_key||'|'||(payload_json->>'invoiceId')||'|'||(payload_json->>'outstandingMinor') FROM forge.reminder_jobs WHERE branch_id=@b AND channel='email'",
            null, ("b", owner.BranchId))).Should().Be($"in@example.com|invoice_overdue|{overdue}|7000");
    }
}
