using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Identity;

/// <summary>
/// Limits for what one person may do alone, and what waits for a second person, as
/// apps/web/tests/database/approvals.test.ts checks them in the BFF.
/// </summary>
public sealed partial class OrganizationRolesTests
{
    [Fact]
    public async Task Only_the_Head_sets_limits_and_only_real_ones()
    {
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        var page = await _head.OkAsync("GET", "/organization");
        page.GetProperty("limits").GetArrayLength().Should().Be(0);
        page.GetProperty("approveNewOwners").GetBoolean().Should().BeFalse();
        page.GetProperty("currencies").EnumerateArray().Select(c => c.GetString()).Should().Equal("INR");

        (await RulesAsync(owner, WithPassword(Limit("expense", 10)))).Status.Should().Be(HttpStatusCode.Forbidden);
        foreach (var wrong in new[]
                 {
                     "\"limits\":5", Limit("salary", 10), Limit("expense", -1), Limit("expense", 10, "RUPEE"),
                     Limits("""{"kind":"void","currency":"INR","aboveMinor":1},{"kind":"void","currency":"inr","aboveMinor":2}"""),
                 })
        {
            (await RulesAsync(_head, WithPassword(wrong))).Status.Should().Be(HttpStatusCode.UnprocessableEntity, wrong);
        }

        (await RulesAsync(_head, WithPassword(Limit("expense", 10)))).Body.GetProperty("limits")[0].GetProperty("kind").GetString().Should().Be("expense");
        var news = (await owner.OkAsync("GET", "/alerts")).GetProperty("accountSecurity").GetProperty("items").EnumerateArray();
        news.Should().Contain(e => e.GetProperty("action").GetString() == "organization.rule_changed" && e.GetProperty("personName").GetString() == "head");
    }

    [Fact]
    public async Task What_one_person_spends_alone_adds_up_across_branches()
    {
        await LimitAsync("expense", 50_000);
        var both = await PersonAsync("both", _organization, "owner", null, _main, _north);
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        (await ExpenseAsync(both, 30_000)).Status.Should().Be(HttpStatusCode.Created);
        await SwitchAsync(both, _north);
        (await ExpenseAsync(both, 20_000)).Status.Should().Be(HttpStatusCode.Created);
        var third = await ExpenseAsync(both, 10_000);
        third.Status.Should().Be(HttpStatusCode.Accepted, "over the limit together");
        var asked = third.Body.GetProperty("approval");
        asked.GetProperty("about").GetString().Should().Be("Rent, Landlord");
        asked.GetProperty("requestedByMe").GetBoolean().Should().BeTrue();
        asked.GetProperty("canApprove").GetBoolean().Should().BeFalse();
        var id = asked.GetProperty("id").GetString()!;

        (await DecideAsync(both, id)).Status.Should().Be(HttpStatusCode.Forbidden, "their own");
        var elsewhere = await DecideAsync(owner, id);
        var missing = await DecideAsync(owner, "x_missing");
        (elsewhere.Status, elsewhere.Body.GetProperty("detail").GetString()).Should()
            .Be((HttpStatusCode.NotFound, missing.Body.GetProperty("detail").GetString()), "another branch's request looks like a missing one");
        (await WaitingAsync(_head)).Should().Be(0, "not in this branch");
        await SwitchAsync(_head, _north);
        (await WaitingAsync(_head)).Should().Be(1);
        (await _head.OkAsync("GET", "/approvals")).GetProperty("items")[0].GetProperty("requestedByName").GetString().Should().Be("both");
        (await _head.SendAsync("POST", $"/approvals/{id}/decision", """{"decision":"approve"}""")).Status.Should().Be(HttpStatusCode.Forbidden, "without a password");

        (await ApproveAsync(_head, id)).GetProperty("approval").GetProperty("status").GetString().Should().Be("approved");
        Code((await DecideAsync(_head, id)).Body).Should().Be("approval-decided");
        (await database.ScalarAsync<string>("SELECT created_by FROM forge.expenses WHERE branch_id=@b AND amount_minor=10000", null, ("b", _north)))
            .Should().Be(both.UserId);
        (await database.ScalarAsync<bool>("SELECT payload IS NULL FROM forge.approval_requests WHERE id=@i", null, ("i", id))).Should().BeTrue();
        (await _head.OkAsync("GET", "/approvals?status=decided")).GetProperty("items")[0].GetProperty("decidedByName").GetString().Should().Be("head");
        Strings((await _head.OkAsync("GET", "/audit?q=approval.")).GetProperty("items"), "action").Should().BeEquivalentTo("approval.approved", "approval.requested");
    }

    [Fact]
    public async Task Two_at_the_same_moment_are_counted_one_after_the_other()
    {
        await LimitAsync("expense", 50_000);
        var first = await PersonAsync("owner", _organization, "owner", _main, _main);
        var second = await SignInAsync("owner", first.Email, Password, first.UserId);
        var answers = await Task.WhenAll(ExpenseAsync(first, 30_000), ExpenseAsync(second, 30_000));
        answers.Select(a => a.Status).Should().BeEquivalentTo([HttpStatusCode.Created, HttpStatusCode.Accepted]);
        var waiting = answers.Single(a => a.Status == HttpStatusCode.Accepted).Body.GetProperty("approval").GetProperty("id").GetString()!;
        (await DecideAsync(first, waiting, "decline")).Body.GetProperty("approval").GetProperty("status").GetString().Should().Be("declined", "taken back");
        await RulesAsync(_head, WithPassword(Limit("expense", 9_000_000, "USD")));
        (await ExpenseAsync(first, 100)).Status.Should().Be(HttpStatusCode.Accepted, "nobody said how much in this currency");
    }

    [Fact]
    public async Task A_delivery_over_the_limit_keeps_nothing()
    {
        await LimitAsync("expense", 1_000);
        var item = await _head.OkAsync(
            "POST", "/inventory", """{"name":"Water","category":"Drinks","unit":"bottle","reorderThreshold":1,"supplier":"Acme","unitCostMinor":100}""");
        var delivery = await _head.SendAsync(
            "POST", $"/inventory/{item.GetProperty("id").GetString()}/movements", """{"delta":100,"cost":{"amountMinor":10000,"supplier":"Acme"}}""");
        Code(delivery.Body).Should().Be("approval-required");
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.inventory_movements WHERE branch_id=@b", null, ("b", _main))).Should().Be(0);
    }

    [Fact]
    public async Task A_discounted_sale_is_made_once_a_second_person_agrees()
    {
        await LimitAsync("discount", 20_000);
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        var monthly = await PlanAsync(200_000);
        var yearly = await PlanAsync(900_000);

        var asked = await EnrollAsync(owner, monthly, 50_000);
        asked.Status.Should().Be(HttpStatusCode.Accepted);
        var member = asked.Body.GetProperty("member").GetProperty("id").GetString()!;
        var approval = asked.Body.GetProperty("approval");
        approval.GetProperty("about").GetString().Should().StartWith("New membership, ");
        approval.GetProperty("memberId").GetString().Should().Be(member);
        approval.GetProperty("personName").GetString().Should().Be("Asha Rao");
        (await StatesAsync(member)).Should().BeNull("no membership yet");
        Code((await EnrollAsync(owner, monthly, 60_000, member)).Body).Should().Be("approval-waiting", "one at a time");
        await ApproveAsync(_head, approval.GetProperty("id").GetString()!);
        (await StatesAsync(member)).Should().Be("active");
        (await database.ScalarAsync<long>("SELECT total_minor FROM forge.invoices WHERE member_id=@m", null, ("m", member))).Should().Be(150_000);

        async Task<Answer> SellAsync(string what, string plan) => await owner.SendAsync(
            "POST",
            $"/memberships/{await database.ScalarAsync<string>("SELECT id FROM forge.memberships WHERE member_id=@m AND status='active'", null, ("m", member))}/{what}",
            $$"""{"planVersionId":"{{plan}}","discountMinor":100000,"discountReason":"Loyal"}""");
        var change = await SellAsync("change-plan", yearly);
        change.Status.Should().Be(HttpStatusCode.Accepted);
        change.Body.TryGetProperty("member", out _).Should().BeFalse();
        (await StatesAsync(member)).Should().Be("active", "nothing changes before");
        await ApproveAsync(_head, change.Body.GetProperty("approval").GetProperty("id").GetString()!);
        (await StatesAsync(member)).Should().Be("cancelled,active");

        var renewal = await SellAsync("renew", monthly);
        renewal.Body.GetProperty("approval").GetProperty("about").GetString().Should().StartWith("Renewal, ");
        await ApproveAsync(_head, renewal.Body.GetProperty("approval").GetProperty("id").GetString()!);
        (await StatesAsync(member)).Should().Be("cancelled,active,scheduled");
    }

    [Fact]
    public async Task What_no_longer_fits_is_not_carried_out()
    {
        await LimitAsync("discount", 0);
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        var plan = await PlanAsync(200_000);
        var asked = await EnrollAsync(owner, plan, 10_000);
        var id = asked.Body.GetProperty("approval").GetProperty("id").GetString()!;
        (await EnrollAsync(owner, plan, 0, asked.Body.GetProperty("member").GetProperty("id").GetString())).Status.Should().Be(HttpStatusCode.Created);
        Code((await DecideAsync(_head, id)).Body).Should().Be("membership-overlap");
        (await WaitingAsync(_head)).Should().Be(1, "still there, to be declined");
        (await DecideAsync(_head, id, "decline")).Status.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task An_invoice_over_the_limit_is_voided_by_two_people()
    {
        await LimitAsync("void", 100_000);
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        var invoice = (await EnrollAsync(owner, await PlanAsync(200_000), 0)).Body.GetProperty("invoice").GetProperty("id").GetString();
        var version = (await owner.OkAsync("GET", $"/invoices/{invoice}")).GetProperty("version").GetInt32();
        var asked = await owner.SendAsync("POST", $"/invoices/{invoice}/void", """{"reason":"Wrong plan"}""", version);
        asked.Status.Should().Be(HttpStatusCode.Accepted);
        asked.Body.GetProperty("approval").GetProperty("invoiceId").GetString().Should().Be(invoice);
        async Task<string?> StatusAsync() => (await owner.OkAsync("GET", $"/invoices/{invoice}")).GetProperty("status").GetString();
        (await StatusAsync()).Should().NotBe("void");
        await ApproveAsync(_head, asked.Body.GetProperty("approval").GetProperty("id").GetString()!);
        (await StatusAsync()).Should().Be("void");
    }

    [Fact]
    public async Task A_new_Owner_needs_a_second_person()
    {
        Code((await RulesAsync(_head, WithPassword("\"approveNewOwners\":true"))).Body).Should().Be("no-second-person");
        var both = await PersonAsync("both", _organization, "owner", null, _main, _north);
        var owner = await PersonAsync("owner", _organization, "owner", _main, _main);
        var manager = await PersonAsync("manager", _organization, "manager", _main, _main);
        (await RulesAsync(_head, WithPassword("\"approveNewOwners\":true"))).Body.GetProperty("approveNewOwners").GetBoolean().Should().BeTrue();

        var asked = await GiveAsync(_head, manager.UserId, "owner", null);
        asked.Status.Should().Be(HttpStatusCode.Accepted);
        var id = asked.Body.GetProperty("approval").GetProperty("id").GetString()!;
        asked.Body.GetProperty("approval").GetProperty("personName").GetString().Should().Be("manager");
        (await DecideAsync(_head, id)).Status.Should().Be(HttpStatusCode.Forbidden, "their own");
        (await DecideAsync(owner, id)).Status.Should().Be(HttpStatusCode.NotFound, "an Owner of one branch");
        (await DecideAsync(manager, id)).Status.Should().Be(HttpStatusCode.NotFound, "for themself");
        await ApproveAsync(both, id);
        (await database.ScalarAsync<string>(
            "SELECT created_by FROM forge.role_assignments WHERE user_id=@u AND role_key='owner' AND revoked_at IS NULL", null, ("u", manager.UserId)))
            .Should().Be(_head.UserId);

        var invited = await InviteAsync(_head, "new-owner", "owner", _main);
        invited.Status.Should().Be(HttpStatusCode.Accepted);
        invited.Body.ToString().Should().NotContain("token");
        invited.Body.GetProperty("approval").GetProperty("personName").GetString().Should().Be("new-owner");
        var invitation = (await ApproveAsync(both, invited.Body.GetProperty("approval").GetProperty("id").GetString()!)).GetProperty("invitation");
        invitation.GetProperty("invitation").GetProperty("createdByName").GetString().Should().Be("head");
        (await Visitor().SendAsync("POST", "/auth/invitations/lookup", Token(invitation.GetProperty("token").GetString()!))).Status.Should().Be(HttpStatusCode.OK);

        Code((await _head.SendAsync(
            "POST", "/users",
            WithPassword($"\"email\":\"{Email("side")}\",\"displayName\":\"Side\",\"role\":\"owner\",\"branchIds\":[\"{_main}\"]"))).Body)
            .Should().Be("approval-required");
    }

    [Fact]
    public async Task A_desk_that_closed_short_is_told_to_the_management()
    {
        await database.ExecuteAsync(
            """
            INSERT INTO forge.cash_sessions (id,branch_id,currency,opened_by,opened_at,opening_float_minor,status,closed_by,closed_at,cash_in_minor,cash_out_minor,expected_minor,counted_minor,variance_minor,close_note)
              VALUES (@id,@b,'INR',@u,now()-interval '2 hours',0,'closed',@u,now()-interval '1 hour',5000,0,5000,4000,-1000,'Short');
            """,
            ("id", $"csh_{_suffix}"), ("b", _main), ("u", _head.UserId));
        var alert = (await _head.OkAsync("GET", "/alerts")).GetProperty("cashShortages");
        alert.GetProperty("count").GetInt32().Should().Be(1);
        alert.GetProperty("items")[0].GetProperty("shortMinor").GetInt64().Should().Be(1_000);
        alert.GetProperty("items")[0].GetProperty("closedByName").GetString().Should().Be("head");
    }

    private static string Limit(string kind, long aboveMinor, string currency = "INR") =>
        Limits($$"""{"kind":"{{kind}}","currency":"{{currency}}","aboveMinor":{{aboveMinor}}}""");

    private static string Limit() => Limits(string.Empty);

    private static string Limits(string rows) => $"\"limits\":[{rows}]";

    private async Task LimitAsync(string kind, long aboveMinor) =>
        (await RulesAsync(_head, WithPassword(Limit(kind, aboveMinor)))).Status.Should().Be(HttpStatusCode.OK);

    /// <summary>A plan on sale; returns its version.</summary>
    private async Task<string> PlanAsync(long price)
    {
        var id = Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES (@p,@b,'Plan '||@price,'',true,1,now());
            INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
              VALUES (@v,@p,1,30,@price,'INR',true,20,'2020-01-01',now());
            """,
            ("p", $"pln_{id}"), ("v", $"plv_{id}"), ("b", _main), ("price", price));
        return $"plv_{id}";
    }

    private static Task<Answer> ExpenseAsync(Person by, long amountMinor) =>
        by.SendAsync("POST", "/expenses", $$"""{"category":"Rent","amountMinor":{{amountMinor}},"supplier":"Landlord"}""");

    private Task<Answer> EnrollAsync(Person by, string plan, long discountMinor, string? memberId = null)
    {
        var member = memberId is null
            ? "\"member\":" + """{"firstName":"Asha","lastName":"Rao","phone":"9812345670","email":"asha@example.test","notes":null,"legacyReference":null}"""
            : $"\"memberId\":\"{memberId}\"";
        var discount = discountMinor == 0 ? string.Empty : $",\"discountMinor\":{discountMinor},\"discountReason\":\"Old friend\"";
        return by.SendAsync(
            "POST", "/enrollments", $$"""{{{member}},"planVersionId":"{{plan}}","startDate":"{{DateTime.UtcNow.AddHours(5.5):yyyy-MM-dd}}"{{discount}}}""");
    }

    private Task<string?> StatesAsync(string memberId) =>
        database.ScalarAsync<string?>("SELECT string_agg(status,',' ORDER BY created_at,id) FROM forge.memberships WHERE member_id=@m", null, ("m", memberId));

    private static Task<JsonElement> SwitchAsync(Person person, string branchId) =>
        person.OkAsync("POST", "/auth/switch-branch", $$"""{"branchId":"{{branchId}}"}""");

    private static Task<Answer> DecideAsync(Person by, string id, string decision = "approve") =>
        by.SendAsync("POST", $"/approvals/{id}/decision", WithPassword($"\"decision\":\"{decision}\""));

    private static async Task<JsonElement> ApproveAsync(Person by, string id)
    {
        var answer = await DecideAsync(by, id);
        answer.Status.Should().Be(HttpStatusCode.OK, answer.Body.ToString());
        return answer.Body;
    }

    /// <summary>How many requests the bell shows somebody.</summary>
    private static async Task<int> WaitingAsync(Person person) =>
        (await person.OkAsync("GET", "/alerts")).GetProperty("approvals").GetProperty("count").GetInt32();
}
