using System.Net;
using System.Text.Json;

namespace Forge.IntegrationTests.Api.Pipeline;

/// <summary>
/// The shared request pipeline must behave like dispatch.ts: status codes, problem codes, messages and headers.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class PipelineParityTests(ApiDatabase database) : IAsyncLifetime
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

    private static string RawCacheControl(HttpResponseMessage response) =>
        string.Join(", ", response.Headers.NonValidated["Cache-Control"]);

    private static async Task<JsonElement> ProblemAsync(HttpResponseMessage response, int status, string code, string detail)
    {
        response.StatusCode.Should().Be((HttpStatusCode)status);
        response.Content.Headers.ContentType!.ToString().Should().Be("application/problem+json; charset=utf-8");
        RawCacheControl(response).Should().Be("private, no-store, no-cache, must-revalidate");
        var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        body.GetProperty("type").GetString().Should().Be($"https://forge.invalid/problems/{code}");
        body.GetProperty("status").GetInt32().Should().Be(status);
        body.GetProperty("detail").GetString().Should().Be(detail);
        body.GetProperty("traceId").GetString().Should().Be(response.Headers.GetValues("X-Correlation-ID").Single());
        Guid.TryParse(body.GetProperty("traceId").GetString(), out _).Should().BeTrue();
        return body;
    }

    [Fact]
    public async Task Health_returns_contract_shape_and_no_store_headers()
    {
        var response = await _client.GetAsync("/api/v1/health");
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        RawCacheControl(response).Should().Be("private, no-store, no-cache, must-revalidate");
        response.Headers.GetValues("X-Correlation-ID").Single().Should().MatchRegex("^[0-9a-f-]{36}$");
        var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        body.EnumerateObject().Select(p => p.Name).Should().Equal("status", "database", "schema", "timestampUtc");
        body.GetProperty("schema").GetString().Should().Be("current");
        body.GetProperty("status").GetString().Should().Be("ok");
        body.GetProperty("database").GetString().Should().Be("connected");
        body.GetProperty("timestampUtc").GetString().Should().MatchRegex(@"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$");
    }

    [Fact]
    public async Task Unknown_operation_is_a_404_problem() =>
        await ProblemAsync(await _client.GetAsync("/api/v1/does-not-exist"), 404, "not-found", "API operation could not be found.");

    [Fact]
    public async Task Method_override_headers_are_rejected()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/health");
        request.Headers.Add("X-HTTP-Method-Override", "DELETE");
        await ProblemAsync(await _client.SendAsync(request), 400, "method-override-forbidden", "HTTP method override headers are not permitted.");
    }

    [Theory]
    [InlineData("/api/v1/probe/owners/%C3%28")]
    [InlineData("/api/v1/probe/owners/%E2%82")]
    public async Task Undecodable_paths_are_rejected(string path) =>
        await ProblemAsync(await _client.GetAsync(path), 400, "invalid-path", "Invalid request path.");

    [Fact]
    public async Task Unsafe_path_parameters_are_rejected()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/owners/a'b").WithSession(token);
        await ProblemAsync(await _client.SendAsync(request), 400, "validation-error", "Invalid path parameter.");
    }

    [Fact]
    public async Task Missing_session_is_401_before_any_database_work() =>
        await ProblemAsync(await _client.GetAsync("/api/v1/probe/session"), 401, "unauthenticated", "Sign in to continue.");

    [Fact]
    public async Task Unknown_session_token_is_401_and_clears_cookie()
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/session").WithSession(new string('A', 43));
        var response = await _client.SendAsync(request);
        await ProblemAsync(response, 401, "unauthenticated", "Sign in to continue.");
        response.Headers.GetValues("Set-Cookie").Should().Contain(c => c.StartsWith("forge_session=;", StringComparison.Ordinal));
    }

    [Fact]
    public async Task Valid_session_reaches_the_endpoint()
    {
        var (token, user, branch) = await database.CreateSessionAsync("trainer");
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/session").WithSession(token);
        var response = await _client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.OK);
        var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync()).RootElement;
        body.GetProperty("userId").GetString().Should().Be(user);
        body.GetProperty("role").GetString().Should().Be("trainer");
        body.GetProperty("branchId").GetString().Should().Be(branch);
    }

    [Fact]
    public async Task Writes_without_csrf_are_rejected_before_authentication()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/probe/desk").WithSession(token).Json("""{"name":"x"}""");
        await ProblemAsync(await _client.SendAsync(request), 403, "csrf-validation-failed", "The security token is missing or invalid. Refresh and retry.");
    }

    [Fact]
    public async Task Cross_origin_writes_are_rejected_even_with_tokens()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/probe/desk").WithSessionAndCsrf(token).Json("""{"name":"x"}""");
        request.Headers.Add("Origin", "https://evil.example");
        await ProblemAsync(await _client.SendAsync(request), 403, "csrf-validation-failed", "The security token is missing or invalid. Refresh and retry.");
    }

    [Theory]
    [InlineData("reception", HttpStatusCode.OK)]
    [InlineData("trainer", HttpStatusCode.Forbidden)]
    [InlineData("member", HttpStatusCode.Forbidden)]
    public async Task Role_groups_are_enforced(string role, HttpStatusCode expected)
    {
        var (token, _, _) = await database.CreateSessionAsync(role);
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/probe/desk").WithSessionAndCsrf(token).Json("""{"name":"  Ada  "}""");
        var response = await _client.SendAsync(request);
        if (expected == HttpStatusCode.OK)
        {
            response.StatusCode.Should().Be(HttpStatusCode.OK);
            (await response.Content.ReadAsStringAsync()).Should().Be("""{"name":"Ada"}""");
        }
        else
        {
            await ProblemAsync(response, 403, "forbidden", "You do not have access to this resource.");
        }
    }

    [Fact]
    public async Task Owner_only_route_rejects_manager()
    {
        var (token, _, _) = await database.CreateSessionAsync("manager");
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/owners/mem_1").WithSession(token);
        await ProblemAsync(await _client.SendAsync(request), 403, "forbidden", "You do not have access to this resource.");
    }

    [Fact]
    public async Task Temporary_password_blocks_other_routes()
    {
        var (token, _, _) = await database.CreateSessionAsync(mustChangePassword: true);
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/session").WithSession(token);
        await ProblemAsync(await _client.SendAsync(request), 403, "password-change-required", "You must change your temporary password before using Forge.");
    }

    [Fact]
    public async Task Write_for_a_branch_that_is_no_longer_active_is_refused()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/probe/desk").WithSessionAndCsrf(token).Json("""{"name":"Ada"}""");
        request.Headers.Add("X-Forge-Branch", "br_other_tab");
        await ProblemAsync(await _client.SendAsync(request), 409, "branch-changed", "Your active branch was changed in another tab. Reload this page before saving.");
    }

    [Fact]
    public async Task Write_for_the_active_branch_or_without_the_header_runs()
    {
        var (token, _, branchId) = await database.CreateSessionAsync();
        foreach (var header in new[] { branchId, null, " " })
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/probe/desk").WithSessionAndCsrf(token).Json("""{"name":"Ada"}""");
            if (header is not null)
            {
                request.Headers.Add("X-Forge-Branch", header);
            }

            (await _client.SendAsync(request)).StatusCode.Should().Be(HttpStatusCode.OK);
        }

        using var read = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/session").WithSession(token);
        read.Headers.Add("X-Forge-Branch", branchId);
        (await _client.SendAsync(read)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Read_for_a_branch_that_is_no_longer_active_is_refused()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/session").WithSession(token);
        request.Headers.Add("X-Forge-Branch", "br_other_tab");
        await ProblemAsync(await _client.SendAsync(request), 409, "branch-changed", "Your active branch has changed. Reload this page.");
    }

    [Theory]
    [InlineData("{not json", "text/plain", 415, "unsupported-media-type", "Request Content-Type must be application/json.")]
    [InlineData("""{"name":"ok"}""", "text/plain; charset=application/json", 415, "unsupported-media-type", "Request Content-Type must be application/json.")]
    [InlineData("""{"name":"ok"}""", null, 415, "unsupported-media-type", "Request Content-Type must be application/json.")]
    [InlineData("", null, 422, "validation-error", "A JSON body is required.")]
    [InlineData("""{"name":"ok"}""", "application/json; charset=utf-8", 200, null, null)]
    [InlineData("{not json", "application/json", 400, "validation-error", "Malformed JSON body.")]
    [InlineData("""{"__proto__":{"x":1},"name":"a"}""", "application/json", 400, "validation-error", "Malformed JSON body.")]
    [InlineData("[1,2]", "application/json", 422, "validation-error", "Expected a JSON object.")]
    [InlineData("   ", "application/json", 422, "validation-error", "A JSON body is required.")]
    [InlineData("""{"name":"   "}""", "application/json", 422, "validation-error", "name is required and must be at most 200 characters.")]
    [InlineData("""{"name":"ok","unexpected":true}""", "application/json", 200, null, null)]
    public async Task Json_input_rules_match_input_ts(string body, string? contentType, int status, string? code, string? detail)
    {
        var (token, _, _) = await database.CreateSessionAsync();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/probe/desk").WithSessionAndCsrf(token);
        request.Content = new StringContent(body);
        request.Content.Headers.ContentType = null;
        if (contentType is not null)
        {
            request.Content.Headers.TryAddWithoutValidation("Content-Type", contentType);
        }

        var response = await _client.SendAsync(request);
        if (code is null)
        {
            response.StatusCode.Should().Be((HttpStatusCode)status, "unknown properties are ignored, as in the BFF");
        }
        else
        {
            await ProblemAsync(response, status, code, detail!);
        }
    }

    [Fact]
    public async Task Unique_violation_maps_to_409_conflict()
    {
        var (token, _, _) = await database.CreateSessionAsync();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/v1/probe/conflict").WithSessionAndCsrf(token);
        await ProblemAsync(await _client.SendAsync(request), 409, "conflict", "A matching record already exists.");
    }

    [Fact]
    public async Task Auth_tier_is_limited_to_30_requests_per_minute_per_client()
    {
        HttpResponseMessage? last = null;
        for (var i = 0; i < 31; i++)
        {
            last?.Dispose();
            last = await _client.GetAsync("/api/v1/auth/probe");
        }

        var body = await ProblemAsync(last!, 429, "rate-limit-exceeded", "Too many requests. Please slow down and try again shortly.");
        body.GetProperty("title").GetString().Should().Be("Too Many Requests");
        int.Parse(last!.Headers.RetryAfter!.ToString(), System.Globalization.CultureInfo.InvariantCulture).Should().BeInRange(1, 60);
    }

    [Fact]
    public async Task OpenApi_document_and_liveness_are_served()
    {
        var openApi = await _client.GetStringAsync("/openapi/v1.json");
        openApi.Should().Contain("/api/v1/health").And.Contain("Forge API");
        (await _client.GetAsync("/healthz")).StatusCode.Should().Be(HttpStatusCode.OK);
    }
}
