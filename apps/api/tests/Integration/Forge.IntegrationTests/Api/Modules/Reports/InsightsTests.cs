using System.Net;
using System.Text.Json;
using Forge.Modules.Reports.Application.Insights;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules.Reports;

/// <summary>The insights summary served by Forge.Modules.Reports (reports.ts), including its attention list.</summary>
[Collection(ApiCollection.Name)]
public sealed class InsightsTests(ApiDatabase database) : IAsyncLifetime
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

    [Theory]
    [InlineData("7d", "2026-12-14", 4, "2026-12-08")]
    [InlineData("30d", "2026-12-14", 4, "2026-11-15")]
    [InlineData("90d", "2026-03-01", 4, "2025-12-02")]
    [InlineData("ytd", "2026-12-14", 4, "2026-04-01")]
    [InlineData("ytd", "2026-02-10", 4, "2025-04-01")]
    [InlineData("ytd", "2026-02-10", 1, "2026-01-01")]
    public void Period_start_matches_bff(string period, string toDay, int financialYearStartMonth, string expected) =>
        InsightsPeriod.FromDay(period, toDay, financialYearStartMonth).Should().Be(expected);

    private async Task<(HttpStatusCode Status, JsonElement Body)> GetAsync(string path, string token)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, path).WithSession(token);
        using var response = await _client.SendAsync(request);
        return (response.StatusCode, JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement.Clone());
    }

    [Fact]
    public async Task Summary_totals_expenses_in_the_period_and_validates_input()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at)
            SELECT 'exp_' || md5(random()::text), @b, 'Rent', v.amount, 'INR', (now() AT TIME ZONE 'Asia/Kolkata')::date - v.age, 'Landlord', u.user_id, now()
            FROM (VALUES (1200, 0), (300, 3), (9999, 60)) v(amount, age), (SELECT user_id FROM forge.user_branches WHERE branch_id=@b LIMIT 1) u
            """,
            ("b", branchId));

        var (status, summary) = await GetAsync("/api/v1/insights/summary?period=7d", token);
        status.Should().Be(HttpStatusCode.OK);
        summary.EnumerateObject().Select(p => p.Name).Should().Equal(
            "period", "fromDay", "toDay", "currency", "grossPaymentsMinor", "refundsMinor", "netCashCollectedMinor", "netExpensesMinor",
            "checkInsCount", "attendanceSeries", "moneySeries", "previous", "source", "limitations", "attention");
        summary.GetProperty("netExpensesMinor").GetInt64().Should().Be(1500);
        summary.GetProperty("currency").GetString().Should().Be("INR");
        summary.GetProperty("attendanceSeries").GetArrayLength().Should().Be(0);

        (await GetAsync("/api/v1/insights/summary", token)).Body.GetProperty("period").GetString().Should().Be("30d");
        var invalid = await GetAsync("/api/v1/insights/summary?period=1y", token);
        invalid.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        invalid.Body.GetProperty("detail").GetString().Should().Be("Invalid period.");
        (await GetAsync("/api/v1/insights/summary?range=7d", token)).Status.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Summary_reads_the_rollups_when_switched_on_and_the_ledgers_when_they_fail()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        var settings = _factory.Services.GetRequiredService<IConfiguration>();
        (settings["Forge:Analytics:Url"], settings["Forge:Analytics:Token"]) = ("http://analytics.test:8090", "service-token");
        const string ledgers = "As recorded in Forge; excludes external bank reconciliation.";
        async Task<JsonElement> SummaryAsync() => (await GetAsync("/api/v1/insights/summary?period=7d", token)).Body;

        (await SummaryAsync()).GetProperty("limitations").GetString().Should().Be(ledgers);
        _analytics.Requests.Should().BeEmpty("the switch is off");

        settings["Forge:Analytics:Insights"] = "on";
        var summary = await SummaryAsync();
        string[] figures = ["grossPaymentsMinor", "refundsMinor", "netCashCollectedMinor", "netExpensesMinor", "checkInsCount"];
        figures.Select(name => summary.GetProperty(name).GetInt64()).Should().Equal(9000, 1000, 8000, 300, 4);
        summary.GetProperty("limitations").GetString().Should().Be($"{ledgers} From analytics rollups refreshed at {FakeAnalytics.RolledUpAt}.");
        summary.GetProperty("attendanceSeries")[0].GetProperty("count").GetInt32().Should().Be(4);
        summary.GetProperty("attention").GetProperty("overdueMaintenanceCount").GetInt32().Should().Be(0);
        _analytics.Requests.Should().ContainSingle().Which.Should().EndWith($" Bearer service-token owner {branchId}");

        _analytics.Status = HttpStatusCode.ServiceUnavailable;
        (await SummaryAsync()).GetProperty("limitations").GetString().Should().Be(ledgers);
    }

    /// <summary>The mirror of insights-summaries.test.ts: days that are over from the summaries, late records counted.</summary>
    [Fact]
    public async Task Summary_takes_past_days_from_the_daily_summaries_and_newer_records_from_the_ledgers()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
            VALUES ('m_' || @b, @b, 'S-1', 'Test', 'Member', 'active', 1, now(), false);
            CREATE TEMP TABLE saved AS SELECT n, amount, day, at, (day::timestamp AT TIME ZONE 'Asia/Kolkata') + interval '1 minute' AS on_day FROM (
              SELECT n, amount, (now() AT TIME ZONE 'Asia/Kolkata')::date - ago AS day, now() - saved_ago AS at
              FROM (VALUES (1, 1000, 20, interval '20 days'), (2, 200, 12, interval '12 days'), (3, 30, 12, interval '5 minutes'), (4, 4, 0, interval '0'))
                v(n, amount, ago, saved_ago)) v;
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
            SELECT 'p_' || n || @b, @b, 'm_' || @b, amount, 'INR', 'cash', on_day, 'test', at FROM saved;
            INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at)
            SELECT 'e_' || n || @b, @b, 'Rent', amount * 2, 'INR', day, 'Test', 'test', at FROM saved;
            INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
            SELECT 'v_' || n || @b, @b, 'm_' || @b, on_day, day, 'device', 'test', at FROM saved;
            DROP TABLE saved;
            """,
            ("b", branchId));
        var live = (await GetAsync("/api/v1/insights/summary", token)).Body;
        live.GetProperty("grossPaymentsMinor").GetInt64().Should().Be(1234);
        live.GetProperty("moneySeries").EnumerateArray().Select(point => point.GetProperty("netCashCollectedMinor").GetInt64())
            .Should().Equal(1000, 230, 4);
        // 12 and 20 days back are before a 7-day period; only the first falls in the 7 days compared with it.
        var week = (await GetAsync("/api/v1/insights/summary?period=7d", token)).Body;
        week.GetProperty("grossPaymentsMinor").GetInt64().Should().Be(4);
        week.GetProperty("previous").GetProperty("grossPaymentsMinor").GetInt64().Should().Be(230);
        week.GetProperty("previous").GetProperty("checkInsCount").GetInt32().Should().Be(2);
        (await GetAsync("/api/v1/insights/summary?period=ytd", token)).Body.TryGetProperty("previous", out _).Should().BeFalse();

        // What the job wrote two hours ago. The day 20 days back says 1 more than the records, to show that it is used.
        await database.ExecuteAsync(
            """
            INSERT INTO forge.analytics_daily (branch_id,day,gross_payments_minor,expenses_minor,check_ins,computed_at)
            SELECT @b, (now() AT TIME ZONE 'Asia/Kolkata')::date - ago, payments, expenses, 1, now() - interval '2 hours'
            FROM (VALUES (20, 1001, 2000), (12, 200, 400)) v(ago, payments, expenses);
            INSERT INTO forge.analytics_rollup_state (branch_id,watermark,last_run_at,last_run_ms,last_days_recomputed)
            VALUES (@b, now() - interval '2 hours', now(), 1, 1);
            """,
            ("b", branchId));
        var summary = (await GetAsync("/api/v1/insights/summary", token)).Body;
        summary.GetProperty("grossPaymentsMinor").GetInt64().Should().Be(1235);
        foreach (var name in new[] { "refundsMinor", "netExpensesMinor", "checkInsCount", "attendanceSeries", "limitations", "attention" })
        {
            summary.GetProperty(name).GetRawText().Should().Be(live.GetProperty(name).GetRawText(), name);
        }

        // A job that stopped more than a week ago is not trusted.
        await database.ExecuteAsync(
            "UPDATE forge.analytics_rollup_state SET watermark=now() - interval '8 days' WHERE branch_id=@b", ("b", branchId));
        (await GetAsync("/api/v1/insights/summary", token)).Body.GetProperty("grossPaymentsMinor").GetInt64().Should().Be(1234);
    }

    [Fact]
    public async Task Attention_list_counts_overdue_maintenance()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        await database.ExecuteAsync(
            """
            INSERT INTO forge.assets (id,branch_id,asset_tag,name,location,status,version,created_at) VALUES ('ast_' || @b, @b, 'A1', 'Rower', '', 'in_service', 1, now());
            INSERT INTO forge.maintenance_tasks (id,branch_id,asset_id,description,due_on,status,version,created_by,created_at)
            SELECT 'mt_' || @b || v.n, @b, 'ast_' || @b, 'Check', v.due::date, v.status, 1, u.user_id, now()
            FROM (VALUES (1, '2000-01-01', 'open'), (2, '2000-01-01', 'done'), (3, '2999-01-01', 'open')) v(n, due, status),
                 (SELECT user_id FROM forge.user_branches WHERE branch_id=@b LIMIT 1) u
            """,
            ("b", branchId));

        var (status, summary) = await GetAsync("/api/v1/insights/summary", token);
        status.Should().Be(HttpStatusCode.OK);
        var body = summary.GetProperty("attention");
        body.GetProperty("ruleLabel").GetString().Should().Be("Rule-based operational attention checklist (no AI/ML predictions)");
        body.GetProperty("overdueMaintenanceCount").GetInt32().Should().Be(1);
        body.GetProperty("openReconciliationIncidentsCount").GetInt32().Should().Be(0);
        body.GetProperty("dueLeadFollowUpsCount").GetInt32().Should().Be(0);
    }

    [Fact]
    public async Task Trainers_cannot_read_insights()
    {
        var (token, _, _) = await database.CreateSessionAsync(role: "trainer");
        (await GetAsync("/api/v1/insights/summary", token)).Status.Should().Be(HttpStatusCode.Forbidden);
    }
}
