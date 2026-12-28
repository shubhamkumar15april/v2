using System.Net;
using System.Text.Json;
using Npgsql;

namespace Forge.IntegrationTests.Api.Modules.Billing;

/// <summary>The cash desk of backoffice.ts served by Forge.Modules.Billing.</summary>
[Collection(ApiCollection.Name)]
public sealed class CashDeskTests(ApiDatabase database) : ApiModuleTest(database)
{
    [Fact]
    public async Task Day_opens_counts_cash_and_closes_with_a_variance_note()
    {
        var owner = await Database.SeedSessionAsync();
        var desk = await ColleagueAsync(owner, "reception");
        (await GetAsync("/cash-desk", desk)).Body.GetProperty("current").ValueKind.Should().Be(JsonValueKind.Null);
        (await SendAsync(HttpMethod.Put, "/cash-desk", desk, """{"status":"open","openingFloatMinor":-1}""")).Detail
            .Should().Be("openingFloatMinor must be a whole number between 0 and 1000000000.");
        var early = await SendAsync(HttpMethod.Put, "/cash-desk", desk, """{"status":"closed","countedMinor":0}""");
        early.Code.Should().Be("cash-session-closed");
        early.Detail.Should().Be("The cash desk is not open.");

        (await SendAsync(HttpMethod.Put, "/cash-desk", desk, """{"openingFloatMinor":0}""")).Detail.Should().Be("Invalid status.");

        var opened = await SendAsync(HttpMethod.Put, "/cash-desk", desk, """{"status":"open","openingFloatMinor":50000}""");
        opened.Status.Should().Be(HttpStatusCode.OK);
        opened.Text("status").Should().Be("open");
        opened.Number("expectedMinor").Should().Be(50000);
        opened.Body.GetProperty("countedMinor").ValueKind.Should().Be(JsonValueKind.Null);
        (await SendAsync(HttpMethod.Put, "/cash-desk", desk, """{"status":"open","openingFloatMinor":0}""")).Code.Should().Be("cash-session-open");

        var member = await SeedMemberAsync(owner.BranchId);
        var cash = await PostAsync("/payments", desk, $$"""{"memberId":"{{member}}","amountMinor":20000,"currency":"INR","method":"cash"}""", NewId("k"));
        cash.Status.Should().Be(HttpStatusCode.Created);
        await PostAsync("/payments", desk, $$"""{"memberId":"{{member}}","amountMinor":9900,"currency":"INR","method":"upi_manual","externalReference":"U1"}""", NewId("k"));
        await Database.ExecuteAsync(
            "INSERT INTO forge.refunds (id,branch_id,payment_id,amount_minor,reason,approved_by,created_by,created_at) VALUES (@r,@b,@p,5000,'x','seed','seed',now())",
            ("r", NewId("rfd")), ("b", owner.BranchId), ("p", cash.Body.GetProperty("payment").GetProperty("id").GetString()));

        var current = (await GetAsync("/cash-desk", desk)).Body.GetProperty("current");
        current.GetProperty("cashInMinor").GetInt64().Should().Be(20000);
        current.GetProperty("cashOutMinor").GetInt64().Should().Be(5000);
        current.GetProperty("expectedMinor").GetInt64().Should().Be(65000);

        (await SendAsync(HttpMethod.Put, "/cash-desk", desk, """{"status":"closed","countedMinor":64000}""")).Detail
            .Should().Be("note is required when the counted cash differs from the expected cash.");
        var closed = await SendAsync(HttpMethod.Put, "/cash-desk", desk, """{"status":"closed","countedMinor":64000,"note":"Short by one note"}""");
        closed.Status.Should().Be(HttpStatusCode.OK);
        closed.Text("status").Should().Be("closed");
        closed.Number("varianceMinor").Should().Be(-1000);
        closed.Text("closedBy").Should().Be(desk.UserId);

        var after = (await GetAsync("/cash-desk", desk)).Body;
        after.GetProperty("current").ValueKind.Should().Be(JsonValueKind.Null);
        after.GetProperty("recent")[0].GetRawText().Should().Be(closed.Body.GetRawText());
        (await CountAsync("forge.audit_events WHERE branch_id=@b AND action IN ('cash.opened','cash.closed')", ("b", owner.BranchId))).Should().Be(2);
    }

    [Fact]
    public async Task Cash_saved_while_the_desk_closes_counts_after_it()
    {
        var owner = await Database.SeedSessionAsync();
        var member = await SeedMemberAsync(owner.BranchId);
        (await SendAsync(HttpMethod.Put, "/cash-desk", owner, """{"status":"open","openingFloatMinor":0}""")).Status.Should().Be(HttpStatusCode.OK);

        await using var closing = new NpgsqlConnection(Database.AdminConnection);
        await closing.OpenAsync();
        await using var transaction = await closing.BeginTransactionAsync();
        await using (var hold = new NpgsqlCommand("SELECT id FROM forge.cash_sessions WHERE branch_id=$1 FOR UPDATE", closing, transaction))
        {
            hold.Parameters.Add(new NpgsqlParameter { Value = owner.BranchId });
            await hold.ExecuteNonQueryAsync();
        }

        var body = $$"""{"memberId":"{{member}}","amountMinor":20000,"currency":"INR","method":"cash"}""";
        var paying = PostAsync("/payments", owner, body, NewId("k"));
        (await Task.WhenAny(paying, Task.Delay(TimeSpan.FromMilliseconds(500)))).Should().NotBeSameAs(paying, "the desk is being closed");
        await using (var close = new NpgsqlCommand(
            """
            UPDATE forge.cash_sessions SET status='closed',cash_in_minor=0,cash_out_minor=0,expected_minor=0,counted_minor=0,variance_minor=0,
              closed_by='seed',closed_at=$2 WHERE branch_id=$1
            """, closing, transaction))
        {
            close.Parameters.Add(new NpgsqlParameter { Value = owner.BranchId });

            // The app's clock, as the app itself uses: the database's may be a little ahead of it.
            close.Parameters.Add(new NpgsqlParameter { Value = DateTime.UtcNow.AddMilliseconds(-2) });
            await close.ExecuteNonQueryAsync();
        }

        await transaction.CommitAsync();
        (await paying).Status.Should().Be(HttpStatusCode.Created);
        (await CountAsync(
            "forge.payments p JOIN forge.cash_sessions s ON s.branch_id=p.branch_id AND p.received_at>s.closed_at WHERE p.branch_id=@b", ("b", owner.BranchId)))
            .Should().Be(1);
    }

    [Fact]
    public async Task Branches_have_their_own_cash_desk()
    {
        var first = await Database.SeedSessionAsync();
        var second = await Database.SeedSessionAsync();
        (await SendAsync(HttpMethod.Put, "/cash-desk", first, """{"status":"open","openingFloatMinor":100}""")).Status.Should().Be(HttpStatusCode.OK);
        (await GetAsync("/cash-desk", second)).Body.GetProperty("current").ValueKind.Should().Be(JsonValueKind.Null);
        (await SendAsync(HttpMethod.Put, "/cash-desk", second, """{"status":"open","openingFloatMinor":200}""")).Status.Should().Be(HttpStatusCode.OK);
    }
}
