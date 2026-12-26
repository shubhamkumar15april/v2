using System.Net;
using System.Text.Json;
using Forge.Api.Pipeline;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Options;
using Forge.IntegrationTests.Api.Contract;
using Forge.IntegrationTests.Api.Hosting;
using Forge.Modularity;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules;

/// <summary>
/// API keys through the real pipeline: what a key opens, its limits, and how it ends. The same cases as the BFF's
/// <c>tests/database/api-keys.test.ts</c>. The probe module stands in for the operations an owner will approve.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ApiKeyTests(ApiDatabase database) : ApiModuleTest(database)
{
    private const string Password = "correct horse battery";

    protected override void AddServices(IServiceCollection services)
    {
        base.AddServices(services);
        services.AddSingleton(new PublicApiScopes(new Dictionary<string, string> { ["probe"] = "Use the probe", ["other"] = "Something else" }));
    }

    private async Task<SeededSession> OwnerAsync()
    {
        var authUserId = Guid.NewGuid();
        Passwords.Accept(Password, authUserId);
        return await Database.SeedSessionAsync(new SessionSeed { AuthUserId = authUserId });
    }

    private async Task<(string Id, string Secret)> NewKeyAsync(SeededSession owner, string more = "")
    {
        var created = await PostAsync("/api-keys", owner, $$"""{"name":"Website","currentPassword":"{{Password}}"{{more}}}""");
        created.Status.Should().Be(HttpStatusCode.Created, created.Body.ToString());
        return (created.Body.GetProperty("key").GetProperty("id").GetString()!, created.Text("secret"));
    }

    private Task<ApiResult> WithKeyAsync(string key, string path, HttpMethod? method = null, string? branch = null)
    {
        var request = new HttpRequestMessage(method ?? HttpMethod.Get, "/api/v1" + path);
        request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {key}");
        if (branch is not null)
        {
            request.Headers.TryAddWithoutValidation("X-Forge-Branch", branch);
        }

        return ReadAsync(method == HttpMethod.Post ? request.Json("{}") : request);
    }

    [Fact]
    public async Task A_key_is_stored_as_a_hash_and_opens_only_its_scopes_in_its_branch()
    {
        var owner = await OwnerAsync();
        var (id, secret) = await NewKeyAsync(owner, ",\"scopes\":[\"probe\"]");
        secret.Should().MatchRegex("^frg_key_[A-Za-z0-9_-]{43}$");
        (await CountAsync("forge.api_keys WHERE id=@id AND secret_hash=@h", ("id", id), ("h", AppSecret.Hash(secret)))).Should().Be(1);
        (await GetAsync("/api-keys", owner)).Body.ToString().Should().NotContain(secret).And.NotContain(AppSecret.Hash(secret));

        var current = await WithKeyAsync(secret, "/api-keys/current");
        current.Status.Should().Be(HttpStatusCode.OK, current.Body.ToString());
        current.Text("branchId").Should().Be(owner.BranchId);
        current.Response.Headers.GetValues("RateLimit-Limit").Should().Equal("60");
        current.Response.Headers.Contains("Access-Control-Allow-Origin").Should().BeFalse();

        var probe = await WithKeyAsync(secret, "/probe/public");
        probe.Text("userId").Should().Be($"api-key:{id}");
        probe.Text("role").Should().Be("reception");
        probe.Text("branchId").Should().Be(owner.BranchId);
        (await WithKeyAsync(secret, "/probe/public", HttpMethod.Post)).Status.Should().Be(HttpStatusCode.OK, "a key needs no CSRF token");

        (await WithKeyAsync(secret, "/probe/public-owners")).Code.Should().Be("forbidden");
        (await WithKeyAsync(secret, "/members")).Code.Should().Be("operation-not-public");
        (await WithKeyAsync(secret, "/probe/public", branch: "br_other")).Code.Should().Be("branch-changed");

        var (_, narrow) = await NewKeyAsync(owner, ",\"scopes\":[\"other\"]");
        (await WithKeyAsync(narrow, "/probe/public")).Code.Should().Be("insufficient-scope");
    }

    [Fact]
    public async Task Making_a_key_needs_the_owner_their_password_and_sensible_values()
    {
        var owner = await OwnerAsync();
        (await PostAsync("/api-keys", owner, """{"name":"x","currentPassword":"wrong"}""")).Status.Should().NotBe(HttpStatusCode.Created);
        foreach (var bad in new[] { "\"scopes\":[\"everything\"]", "\"requestsPerMinute\":100000", "\"expiresInDays\":0" })
        {
            (await PostAsync("/api-keys", owner, $$"""{"name":"x","currentPassword":"{{Password}}",{{bad}}}""")).Status
                .Should().Be(HttpStatusCode.UnprocessableEntity, bad);
        }

        (await PostAsync("/api-keys", await ColleagueAsync(owner, "manager"))).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task An_unknown_key_and_a_person_are_refused()
    {
        var owner = await OwnerAsync();
        (await GetAsync("/api-keys/current", owner)).Status.Should().Be(HttpStatusCode.Unauthorized);
        (await WithKeyAsync("frg_key_" + new string('a', 43), "/probe/public")).Code.Should().Be("invalid-api-key");
        (await WithKeyAsync("frg_key_short", "/probe/public")).Code.Should().Be("invalid-api-key");
        (await WithKeyAsync("something-else", "/probe/public")).Code.Should().Be("unauthenticated");
    }

    [Fact]
    public async Task The_limits_hold_when_requests_arrive_together()
    {
        var owner = await OwnerAsync();
        var (id, secret) = await NewKeyAsync(owner, ",\"requestsPerMinute\":5");
        var answers = await Task.WhenAll(Enumerable.Range(0, 12).Select(_ => WithKeyAsync(secret, "/api-keys/current")));
        var passed = answers.Count(a => a.Status == HttpStatusCode.OK);
        var refused = answers.Where(a => a.Status == HttpStatusCode.TooManyRequests).ToList();

        // The minute may turn over once on the way.
        passed.Should().BeInRange(5, 10);
        (passed + refused.Count).Should().Be(12);
        refused[0].Response.Headers.RetryAfter!.Delta!.Value.TotalSeconds.Should().BePositive();
        var mine = (await GetAsync("/api-keys", owner)).Body.GetProperty("items").EnumerateArray().Single(k => k.GetProperty("id").GetString() == id);
        mine.GetProperty("requestsToday").GetInt32().Should().Be(passed);
        mine.GetProperty("refusedToday").GetInt32().Should().Be(refused.Count);

        var (_, daily) = await NewKeyAsync(owner, ",\"requestsPerDay\":1");
        (await WithKeyAsync(daily, "/api-keys/current")).Status.Should().Be(HttpStatusCode.OK);
        (await WithKeyAsync(daily, "/api-keys/current")).Status.Should().Be(HttpStatusCode.TooManyRequests);
    }

    [Fact]
    public async Task A_key_is_replaced_with_an_overlap_revoked_at_once_and_expires()
    {
        var owner = await OwnerAsync();
        var (id, first) = await NewKeyAsync(owner);
        async Task<int> StatusAsync(string key) => (int)(await WithKeyAsync(key, "/api-keys/current")).Status;
        async Task<string> RotateAsync(int hours)
        {
            var rotated = await PostAsync($"/api-keys/{id}/rotate", owner, $$"""{"currentPassword":"{{Password}}","keepOldForHours":{{hours}}}""");
            rotated.Status.Should().Be(HttpStatusCode.OK, rotated.Body.ToString());
            return rotated.Text("secret");
        }

        var second = await RotateAsync(1);
        (await StatusAsync(first), await StatusAsync(second)).Should().Be((200, 200));
        var third = await RotateAsync(0);
        (await StatusAsync(first), await StatusAsync(second), await StatusAsync(third)).Should().Be((401, 401, 200));

        (await SendAsync(HttpMethod.Delete, $"/api-keys/{id}", owner)).Text("status").Should().Be("revoked");
        (await StatusAsync(third)).Should().Be(401);
        (await PostAsync($"/api-keys/{id}/rotate", owner, $$"""{"currentPassword":"{{Password}}"}""")).Status.Should().Be(HttpStatusCode.Conflict);

        var (old, expired) = await NewKeyAsync(owner);
        await Database.ExecuteAsync("UPDATE forge.api_keys SET expires_at=now()-interval '1 second' WHERE id=@id", ("id", old));
        (await StatusAsync(expired)).Should().Be(401);
    }

    [Fact]
    public void The_default_limits_are_the_ones_in_the_contract()
    {
        var limits = JsonSerializer.SerializeToElement(new RateLimitOptions(), JsonSerializerOptions.Web);
        var documented = ContractOperations.ReadJson("openapi.json").GetProperty("x-forge-rate-limits").GetProperty("defaults");
        foreach (var limit in documented.EnumerateObject())
        {
            limits.GetProperty(limit.Name).GetInt32().Should().Be(limit.Value.GetInt32(), limit.Name);
        }

        limits.EnumerateObject().Count().Should().Be(documented.EnumerateObject().Count());
    }
}
