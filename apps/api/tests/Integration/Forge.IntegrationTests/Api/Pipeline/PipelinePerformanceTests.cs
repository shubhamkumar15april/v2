using System.Diagnostics;
using System.Net;

namespace Forge.IntegrationTests.Api.Pipeline;

/// <summary>
/// Latency of the shared pipeline under concurrency (rate limit, CSRF-free GET, session SQL with sliding touch,
/// authorization, JSON) against PostgreSQL 17. Budget from the spec (A10.2): p95 ≤ 300 ms for lookups.
/// This measures framework overhead only; per-module benchmarks on the A10.1 dataset are still required.
/// </summary>
[Collection(ApiCollection.Name)]
[Trait("Category", "Performance")]
public sealed class PipelinePerformanceTests(ApiDatabase database, ITestOutputHelper output)
{
    private const int Workers = 16;
    private const int RequestsPerWorker = 25;

    private static double Percentile(List<double> sorted, double p) => sorted[(int)Math.Ceiling(p * sorted.Count) - 1];

    private async Task<List<double>> MeasureAsync(HttpClient client, Func<int, HttpRequestMessage> request)
    {
        // Warm-up: JIT, connection pool, prepared statements.
        for (var i = 0; i < 10; i++)
        {
            using var warm = await client.SendAsync(request(i % Workers));
        }

        var samples = new System.Collections.Concurrent.ConcurrentBag<double>();
        await Task.WhenAll(Enumerable.Range(0, Workers).Select(async worker =>
        {
            for (var i = 0; i < RequestsPerWorker; i++)
            {
                using var message = request(worker);
                var stopwatch = Stopwatch.StartNew();
                using var response = await client.SendAsync(message);
                stopwatch.Stop();
                if (response.StatusCode != HttpStatusCode.OK)
                {
                    await File.AppendAllTextAsync(Path.Combine(AppContext.BaseDirectory, "perf-results.txt"), $"non-200: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}{Environment.NewLine}");
                }

                response.StatusCode.Should().Be(HttpStatusCode.OK);
                samples.Add(stopwatch.Elapsed.TotalMilliseconds);
            }
        }));
        var sorted = samples.Order().ToList();
        return sorted;
    }

    [Fact]
    public async Task Authenticated_lookup_p95_is_within_the_300ms_budget()
    {
        var sessions = new List<string>();
        for (var i = 0; i < Workers; i++)
        {
            sessions.Add((await database.CreateSessionAsync("reception")).Token);
        }

        await using var factory = new ForgeApiFactory(database.RuntimeConnection);
        using var client = factory.CreateApiClient();

        var authenticated = await MeasureAsync(client, worker =>
            new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/session").WithSession(sessions[worker]));
        var health = await MeasureAsync(client, _ => new HttpRequestMessage(HttpMethod.Get, "/api/v1/health"));

        foreach (var (name, sorted) in new[] { ("authenticated probe", authenticated), ("health", health) })
        {
            var line = $"{name}: n={sorted.Count} p50={Percentile(sorted, 0.50):F1} ms p95={Percentile(sorted, 0.95):F1} ms p99={Percentile(sorted, 0.99):F1} ms max={sorted[^1]:F1} ms (concurrency {Workers})";
            output.WriteLine(line);
            await File.AppendAllTextAsync(Path.Combine(AppContext.BaseDirectory, "perf-results.txt"), line + Environment.NewLine);
        }

        Percentile(authenticated, 0.95).Should().BeLessThan(300);
        Percentile(health, 0.95).Should().BeLessThan(300);
    }
}
