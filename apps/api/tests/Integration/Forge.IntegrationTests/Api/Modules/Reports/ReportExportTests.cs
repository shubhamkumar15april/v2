using System.Net;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules.Reports;

/// <summary>
/// GET /reports/{name} served by Forge.Modules.Reports (reports.ts <c>report()</c>): validation, JSON totals and caps,
/// C# membership access statuses, CSV columns with formula neutralization, the audit row and access.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ReportExportTests(ApiDatabase database) : IAsyncLifetime
{
    private readonly FakeAnalytics _analytics = new();
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(
            database.RuntimeConnection,
            services: services => services.AddHttpClient("forge-analytics").ConfigurePrimaryHttpMessageHandler(() => _analytics));
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<(HttpStatusCode Status, string Text, HttpResponseMessage Response)> GetAsync(string path, string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path).WithSession(token);
        var response = await _client.SendAsync(request);
        return (response.StatusCode, await response.Content.ReadAsStringAsync(), response);
    }

    private static string Detail(string text) => JsonDocument.Parse(text).RootElement.GetProperty("detail").GetString()!;

    private Task SeedExpensesAsync(string branchId) => database.ExecuteAsync(
        """
        INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at)
        SELECT 'exp_' || md5(random()::text), @b, 'Rent', v.amount, 'INR', (now() AT TIME ZONE 'Asia/Kolkata')::date - v.age, v.supplier, u.user_id, now()
        FROM (VALUES (1200, 0, 'Landlord'), (300, 3, '=HYPERLINK("x")'), (9999, 60, 'Old')) v(amount, age, supplier),
          (SELECT user_id FROM forge.user_branches WHERE branch_id=@b LIMIT 1) u
        """,
        ("b", branchId));

    /// <summary>The rows beyond the limit are counted by the database, not read.</summary>
    [Fact]
    public async Task Long_report_sends_2000_rows_and_records_the_full_count()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,allow_duplicate_phone,status,version,created_at)
            SELECT 'm' || n || @b, @b, 'R-' || lpad(n::text,6,'0'), 'Asha', 'Rao', false, 'active', 1, now() FROM generate_series(1,2003) n
            """,
            ("b", branchId));

        var (status, text, _) = await GetAsync("/api/v1/reports/membership_status", token);
        status.Should().Be(HttpStatusCode.OK, text);
        var rows = JsonDocument.Parse(text).RootElement.GetProperty("rows");
        rows.GetArrayLength().Should().Be(2000);
        rows[1999].GetProperty("memberCode").GetString().Should().Be("R-002000");
        (await database.ScalarAsync<string>(
            "SELECT metadata::text FROM forge.audit_events WHERE branch_id=@b AND action='report.exported'", null, ("b", branchId)))
            .Should().Contain("\"rowCount\": 2003");
    }

    [Fact]
    public async Task Json_report_totals_every_row_and_records_an_audit_row()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        await SeedExpensesAsync(branchId);

        var (status, text, _) = await GetAsync("/api/v1/reports/expenses", token);
        status.Should().Be(HttpStatusCode.OK);
        var body = JsonDocument.Parse(text).RootElement;
        body.GetProperty("report").GetString().Should().Be("expenses");
        body.GetProperty("currency").GetString().Should().Be("INR");
        body.GetProperty("netExpensesMinor").GetInt64().Should().Be(1500);
        var rows = body.GetProperty("rows").EnumerateArray().ToList();
        rows.Select(r => r.GetProperty("amountMinor").GetInt64()).Should().Equal(300, 1200);
        rows[0].GetProperty("expenseDate").GetString().Should().MatchRegex(@"^\d{4}-\d\d-\d\d$");
        rows[0].GetProperty("reversesExpenseId").ValueKind.Should().Be(JsonValueKind.Null);

        (await database.ScalarAsync<string>(
            "SELECT metadata::text FROM forge.audit_events WHERE branch_id=@b AND action='report.exported' ORDER BY occurred_at DESC LIMIT 1",
            null,
            ("b", branchId))).Should().Contain("\"rowCount\": 2");
    }

    [Fact]
    public async Task Membership_status_uses_the_shared_status_rule()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,allow_duplicate_phone,status,version,created_at)
            VALUES ('mem_' || md5(random()::text),@b,'M-900001','Asha','Rao',NULL,NULL,false,'active',1,now()),
              ('mem_' || md5(random()::text),@b,'M-900002','Ravi','Das',NULL,NULL,false,'inactive',1,now())
            """,
            ("b", branchId));

        var (_, text, _) = await GetAsync("/api/v1/reports/membership_status", token);
        var rows = JsonDocument.Parse(text).RootElement.GetProperty("rows");
        rows[1].GetProperty("accessStatus").GetString().Should().Be("inactive", "they left the gym, as the Members page shows");
        var row = rows[0];
        row.GetProperty("memberCode").GetString().Should().Be("M-900001");
        row.GetProperty("name").GetString().Should().Be("Asha Rao");
        row.GetProperty("accessStatus").GetString().Should().Be("none");

        var (_, csv, _) = await GetAsync("/api/v1/reports/membership_status?format=csv", token);
        csv.Should().Be("\"member_code\",\"member_name\",\"access_status\"\r\n\"M-900001\",\"Asha Rao\",\"none\"\r\n\"M-900002\",\"Ravi Das\",\"inactive\"\r\n");
    }

    [Fact]
    public async Task Csv_report_streams_columns_with_formulas_neutralized()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        await SeedExpensesAsync(branchId);

        var (status, text, response) = await GetAsync("/api/v1/reports/expenses?format=csv", token);
        status.Should().Be(HttpStatusCode.OK);
        response.Content.Headers.ContentType!.MediaType.Should().Be("text/csv");
        response.Content.Headers.ContentDisposition!.FileName.Should().MatchRegex("^\"?forge-expenses-.*\\.csv\"?$");
        var lines = text.Split("\r\n", StringSplitOptions.RemoveEmptyEntries);
        lines[0].Should().Be(
            "\"id\",\"category\",\"amount_minor\",\"currency\",\"expense_date\",\"supplier\",\"reference\",\"reverses_expense_id\",\"reversal_reason\"");
        lines.Should().HaveCount(3);
        lines[1].Should().Contain(",\"300\",\"INR\",").And.Contain(",\"'=HYPERLINK(\"\"x\"\")\",\"\",\"\",\"\"");
    }

    /// <summary>
    /// April: 1,000.50 cash and 500 online received, 200 refunded in May, 300 rent with 100 of it reversed; May: 700 UPI.
    /// One payment and one expense lie just outside the window, and one payment belongs to another branch.
    /// </summary>
    private async Task<string> SeedAccountsAsync(string branchId)
    {
        var (_, _, other) = await database.CreateSessionAsync();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,allow_duplicate_phone,status,version,created_at)
            SELECT 'mem_' || b, b, 'M-' || right(b, 6), 'Asha', 'Rao', false, 'active', 1, now()
            FROM unnest(ARRAY[@b, @o]) b;
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,external_reference,recorded_by,created_at)
            SELECT 'pay_' || v.n || v.branch, v.branch, 'mem_' || v.branch, v.amount, 'INR', v.method, v.at, v.ref, 'usr_x', now()
            FROM (VALUES
              (1, @b, 100050, 'cash', '2026-03-31T18:30:00Z'::timestamptz, NULL),
              (2, @b, 50000, 'razorpay', '2026-04-10T06:00:00Z', 'pay_rzp1'),
              (3, @b, 70000, 'upi_manual', '2026-05-31T18:29:59Z', '=UTR1'),
              (4, @b, 999, 'cash', '2026-05-31T18:30:00Z', NULL),
              (5, @o, 888, 'cash', '2026-04-10T06:00:00Z', NULL)) v(n, branch, amount, method, at, ref);
            INSERT INTO forge.refunds (id,branch_id,payment_id,amount_minor,reason,approved_by,created_by,created_at)
            VALUES ('ref_' || @b, @b, 'pay_2' || @b, 20000, 'Moved away', 'usr_x', 'usr_x', '2026-05-02T06:00:00Z');
            INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,reference,reverses_expense_id,reversal_reason,created_by,created_at)
            VALUES ('exp_1' || @b, @b, 'Rent', 30000, 'INR', '2026-04-05', 'Landlord', 'R-1', NULL, NULL, 'usr_x', now()),
              ('exp_2' || @b, @b, 'Rent', -10000, 'INR', '2026-04-06', 'Landlord', NULL, 'exp_1' || @b, 'Too much', 'usr_x', now()),
              ('exp_3' || @b, @b, 'Rent', 777, 'INR', '2026-06-01', 'Landlord', NULL, NULL, NULL, 'usr_x', now());
            """,
            ("b", branchId), ("o", other));
        return "from=2026-04-01&to=2026-05-31";
    }

    [Fact]
    public async Task Monthly_accounts_and_day_book_agree_and_stay_in_their_branch_and_window()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        var window = await SeedAccountsAsync(branchId);

        var monthly = JsonDocument.Parse((await GetAsync($"/api/v1/reports/monthly_accounts?{window}", token)).Text).RootElement;
        var months = monthly.GetProperty("rows").EnumerateArray().ToList();
        months.Select(m => m.GetProperty("month").GetString()).Should().Equal("2026-04", "2026-05");
        string[] keys = ["cashMinor", "upiMinor", "cardMinor", "bankTransferMinor", "onlineMinor", "otherMinor", "receivedMinor", "refundsMinor", "expensesMinor", "balanceMinor"];
        long[] Values(int i) => keys.Select(k => months[i].GetProperty(k).GetInt64()).ToArray();
        Values(0).Should().Equal(100050, 0, 0, 0, 50000, 0, 150050, 0, 20000, 130050);
        Values(1).Should().Equal(0, 70000, 0, 0, 0, 0, 70000, 20000, 0, 50000);
        monthly.GetProperty("totalBalanceMinor").GetInt64().Should().Be(180050);

        var book = JsonDocument.Parse((await GetAsync($"/api/v1/reports/day_book?{window}", token)).Text).RootElement;
        book.GetProperty("rows").EnumerateArray().Select(r => r.GetProperty("type").GetString())
            .Should().Equal("Payment", "Expense", "Expense reversal", "Payment", "Refund", "Payment");
        book.GetProperty("totalMoneyInMinor").GetInt64().Should().Be(monthly.GetProperty("totalReceivedMinor").GetInt64());
        book.GetProperty("totalMoneyOutMinor").GetInt64().Should().Be(
            monthly.GetProperty("totalRefundsMinor").GetInt64() + monthly.GetProperty("totalExpensesMinor").GetInt64());
    }

    [Fact]
    public async Task Account_downloads_are_in_rupees_and_safe_to_open_in_a_spreadsheet()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        var window = await SeedAccountsAsync(branchId);

        var monthly = (await GetAsync($"/api/v1/reports/monthly_accounts?{window}&format=csv", token)).Text.Split("\r\n");
        monthly[0].Should().Be("\"month\",\"cash\",\"upi\",\"card\",\"bank_transfer\",\"online\",\"other\",\"received\",\"refunds\",\"expenses\",\"balance\"");
        monthly[1].Should().Be("\"2026-04\",\"1000.50\",\"0.00\",\"0.00\",\"0.00\",\"500.00\",\"0.00\",\"1500.50\",\"0.00\",\"200.00\",\"1300.50\"");

        var book = (await GetAsync($"/api/v1/reports/day_book?{window}&format=csv", token)).Text.Split("\r\n");
        book[0].Should().Be("\"date\",\"type\",\"detail\",\"invoice\",\"reference\",\"party\",\"note\",\"money_in\",\"money_out\",\"forge_id\"");
        book[3].Should().StartWith("\"2026-04-06\",\"Expense reversal\",\"Rent\",\"\",\"\",\"Landlord\",\"Too much\",\"\",\"-100.00\"");
        book[5].Should().StartWith("\"2026-05-02\",\"Refund\",\"Online (Razorpay)\",\"\",\"pay_rzp1\",").And.Contain("\"Moved away\",\"\",\"200.00\"");
        book[6].Should().StartWith("\"2026-05-31\",\"Payment\",\"UPI\",\"\",\"'=UTR1\",");
    }

    [Fact]
    public async Task Excel_comes_from_the_analytics_service_for_accounts_by_month_only()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        const string url = "/api/v1/reports/monthly_accounts?from=2026-04-01&to=2026-05-31";
        async Task<bool> OfferedAsync() => JsonDocument.Parse((await GetAsync(url, token)).Text).RootElement.GetProperty("excelAvailable").GetBoolean();

        (await OfferedAsync()).Should().BeFalse("the service is not set up");
        _analytics.Requests.Should().BeEmpty();
        var settings = _factory.Services.GetRequiredService<IConfiguration>();
        (settings["Forge:Analytics:Url"], settings["Forge:Analytics:Token"]) = ("http://analytics.test:8090/", "service-token");
        (await OfferedAsync()).Should().BeTrue();

        using var request = new HttpRequestMessage(HttpMethod.Get, $"{url}&format=xlsx").WithSession(token);
        using var file = await _client.SendAsync(request);
        file.StatusCode.Should().Be(HttpStatusCode.OK);
        (await file.Content.ReadAsByteArrayAsync()).Should().Equal(FakeAnalytics.Workbook);
        file.Content.Headers.ContentType!.MediaType.Should().Be("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        file.Content.Headers.ContentDisposition!.ToString().Should().Contain("forge-monthly-accounts-2026-04-01-to-2026-05-31.xlsx");
        _analytics.Requests[^1].Should().Be($"/v1/exports/summary.xlsx?from=2026-04-01&to=2026-05-31 Bearer service-token owner {branchId}");
        const string exports = "SELECT count(*) FROM forge.audit_events WHERE branch_id=@b AND action='report.exported' AND metadata->>'format'='xlsx'";
        (await database.ScalarAsync<long>(exports, null, ("b", branchId))).Should().Be(1);

        _analytics.Status = HttpStatusCode.ServiceUnavailable;
        (await OfferedAsync()).Should().BeFalse("the rollup is too old");
        var (refused, text, _) = await GetAsync($"{url}&format=xlsx", token);
        refused.Should().Be(HttpStatusCode.ServiceUnavailable);
        Detail(text).Should().Be("The Excel file is not available right now. Download the CSV file instead.");
        (await database.ScalarAsync<long>(exports, null, ("b", branchId))).Should().Be(1);
        Detail((await GetAsync("/api/v1/reports/day_book?format=xlsx", token)).Text).Should().Be("Excel is only available for Accounts by month.");
    }

    [Fact]
    public async Task Accounts_by_month_come_from_the_rollups_only_when_switched_on_and_right()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        const string url = "/api/v1/reports/monthly_accounts?from=2026-04-01&to=2026-05-31";
        var settings = _factory.Services.GetRequiredService<IConfiguration>();
        (settings["Forge:Analytics:Url"], settings["Forge:Analytics:Token"]) = ("http://analytics.test:8090", "service-token");
        async Task<JsonElement> ReportAsync() => JsonDocument.Parse((await GetAsync(url, token)).Text).RootElement;

        var ledgers = await ReportAsync();
        ledgers.GetProperty("totalReceivedMinor").GetInt64().Should().Be(0, "the switch is off");
        ledgers.TryGetProperty("rolledUpAt", out _).Should().BeFalse();

        settings["Forge:Analytics:Insights"] = "On";
        var rollups = await ReportAsync();
        rollups.GetProperty("rolledUpAt").GetString().Should().Be(FakeAnalytics.RolledUpAt);
        rollups.GetProperty("excelAvailable").GetBoolean().Should().BeTrue();
        var rows = rollups.GetProperty("rows").EnumerateArray().ToList();
        rows.Select(r => r.GetProperty("month").GetString()).Should().Equal("2026-04", "2026-05");
        string[] amounts = ["cashMinor", "upiMinor", "otherMinor", "receivedMinor", "refundsMinor", "expensesMinor", "balanceMinor"];
        amounts.Select(name => rows[0].GetProperty(name).GetInt64()).Should().Equal(600_000, 300_000, 0, 900_000, 50_000, 20_000, 830_000);
        rows[1].GetProperty("receivedMinor").GetInt64().Should().Be(0);
        (await GetAsync($"{url}&format=csv", token)).Text.Should().Contain("6000.00").And.Contain("8300.00");

        _analytics.CashMinor = 600_001;
        var refused = await ReportAsync();
        refused.GetProperty("totalReceivedMinor").GetInt64().Should().Be(0, "methods that do not add up are not trusted");
        refused.GetProperty("excelAvailable").GetBoolean().Should().BeFalse();
    }

    [Fact]
    public async Task Lead_funnel_counts_only_leads_and_activities_inside_the_window()
    {
        // F-16 (owner decision): the From–To window applies, like the other reports.
        var (token, _, branchId) = await database.CreateSessionAsync();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.leads (id,branch_id,first_name,last_name,phone,source,stage,owner_user_id,version,created_at)
            SELECT 'ld_' || md5(random()::text), @b, 'Lead', v.stage, '+9198' || lpad((random()*1e8)::int::text, 8, '0'), 'walk_in', v.stage, u.user_id, 1,
              ('2026-03-10'::date + v.offset_days)::timestamp AT TIME ZONE 'Asia/Kolkata' + interval '10 hours'
            FROM (VALUES ('new', 0), ('won', 1), ('new', -40)) v(stage, offset_days),
              (SELECT user_id FROM forge.user_branches WHERE branch_id=@b LIMIT 1) u;
            INSERT INTO forge.lead_activities (id,branch_id,lead_id,type,note,occurred_at,actor_user_id)
            SELECT 'la_' || md5(random()::text || l.id), l.branch_id, l.id, 'created', 'Stage: new (walk_in)', l.created_at, l.owner_user_id
            FROM forge.leads l WHERE l.branch_id=@b;
            """,
            ("b", branchId));

        var (status, text, _) = await GetAsync("/api/v1/reports/lead_funnel?from=2026-03-01&to=2026-03-31", token);
        status.Should().Be(HttpStatusCode.OK);
        var root = JsonDocument.Parse(text).RootElement;
        root.GetProperty("stages").EnumerateArray()
            .Select(s => (s.GetProperty("stage").GetString(), s.GetProperty("count").GetInt32()))
            .Should().Equal(("new", 1), ("won", 1));
        root.GetProperty("activitiesCount").GetInt32().Should().Be(2);
    }

    [Fact]
    public async Task Validates_names_windows_query_keys_and_access()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        var (unknown, text, _) = await GetAsync("/api/v1/reports/nope", token);
        unknown.Should().Be(HttpStatusCode.UnprocessableEntity);
        Detail(text).Should().Be("Unknown report.");
        Detail((await GetAsync("/api/v1/reports/attendance?from=2026-02-01&to=2026-01-01", token)).Text)
            .Should().Be("'to' must be greater than or equal to 'from'.");
        Detail((await GetAsync("/api/v1/reports/attendance?from=2024-01-01&to=2026-01-02", token)).Text)
            .Should().Be("Reports support a maximum window of 731 days per request.");
        Detail((await GetAsync("/api/v1/reports/attendance?format=xml", token)).Text).Should().Be("Invalid format.");
        (await GetAsync("/api/v1/reports/attendance?limit=5", token)).Status.Should().Be(HttpStatusCode.BadRequest);

        var (lead, leadText, _) = await GetAsync("/api/v1/reports/lead_funnel", token);
        lead.Should().Be(HttpStatusCode.OK);
        JsonDocument.Parse(leadText).RootElement.GetProperty("stages").GetArrayLength().Should().Be(0);

        var (desk, _, _) = await database.CreateSessionAsync("reception");
        (await GetAsync("/api/v1/reports/attendance", desk)).Status.Should().Be(HttpStatusCode.Forbidden);
    }
}
