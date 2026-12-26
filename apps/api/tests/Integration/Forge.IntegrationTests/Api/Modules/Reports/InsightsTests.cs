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
            "checkInsCount", "attendanceSeries", "source", "limitations", "attention");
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
