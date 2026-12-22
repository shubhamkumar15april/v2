using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Reports;

/// <summary>
/// GET /reports/{name} served by Forge.Modules.Reports (reports.ts <c>report()</c>): validation, JSON totals and caps,
/// C# membership access statuses, CSV columns with formula neutralization, the audit row and access.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ReportExportTests(ApiDatabase database) : IAsyncLifetime
{
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(database.RuntimeConnection);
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
    public async Task Membership_status_uses_the_csharp_access_rules()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,allow_duplicate_phone,status,version,created_at)
            VALUES ('mem_' || md5(random()::text),@b,'M-900001','Asha','Rao',NULL,NULL,false,'active',1,now())
            """,
            ("b", branchId));

        var (_, text, _) = await GetAsync("/api/v1/reports/membership_status", token);
        var row = JsonDocument.Parse(text).RootElement.GetProperty("rows")[0];
        row.GetProperty("memberCode").GetString().Should().Be("M-900001");
        row.GetProperty("name").GetString().Should().Be("Asha Rao");
        row.GetProperty("accessStatus").GetString().Should().Be("none");

        var (_, csv, _) = await GetAsync("/api/v1/reports/membership_status?format=csv", token);
        csv.Should().Be("\"member_code\",\"member_name\",\"access_status\"\r\n\"M-900001\",\"Asha Rao\",\"none\"\r\n");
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
