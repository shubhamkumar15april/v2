using System.Net;
using System.Text;
using System.Web;

namespace Forge.IntegrationTests.Api.Modules.Reports;

/// <summary>The Python analytics service as the API sees it: one month of figures for the asked window, and a workbook.</summary>
internal sealed class FakeAnalytics : HttpMessageHandler
{
    public const string RolledUpAt = "2026-12-21T09:00:00+00:00";

    public static readonly byte[] Workbook = [0x50, 0x4b, 3, 4, 9];

    public List<string> Requests { get; } = [];

    public HttpStatusCode Status { get; set; } = HttpStatusCode.OK;

    /// <summary>What the month's payment methods add up to; the month itself always says 900000.</summary>
    public long CashMinor { get; set; } = 600_000;

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        string Header(string name) => request.Headers.TryGetValues(name, out var values) ? values.Single() : "";
        var uri = request.RequestUri!;
        Requests.Add($"{uri.PathAndQuery} {Header("Authorization")} {Header("X-Forge-Role")} {Header("X-Forge-Branch")}");
        var query = HttpUtility.ParseQueryString(uri.Query);
        var (from, to) = (query["from"]!, query["to"]!);
        var window = $"\"fromDay\":\"{from}\",\"toDay\":\"{to}\",\"rolledUpAt\":\"{RolledUpAt}\"";
        HttpContent content = uri.AbsolutePath switch
        {
            "/v1/insights/daily-totals" => Json(
                $"{{{window},\"grossPaymentsMinor\":9000,\"refundsMinor\":1000,\"netExpensesMinor\":300,\"checkInsCount\":4,"
                + $"\"attendanceSeries\":[{{\"day\":\"{to}\",\"count\":4}}]}}"),
            "/v1/insights/monthly" => Json(
                $"{{{window},\"months\":[{{\"month\":\"{from[..7]}\",\"grossPaymentsMinor\":900000,\"refundsMinor\":50000,\"netExpensesMinor\":20000,"
                + $"\"paymentMethods\":[{{\"method\":\"cash\",\"amountMinor\":{CashMinor}}},{{\"method\":\"upi_manual\",\"amountMinor\":300000}}]}}]}}"),
            _ => new ByteArrayContent(Workbook),
        };
        return Task.FromResult(new HttpResponseMessage(Status) { Content = content });
    }

    private static StringContent Json(string text) => new(text, Encoding.UTF8, "application/json");
}
