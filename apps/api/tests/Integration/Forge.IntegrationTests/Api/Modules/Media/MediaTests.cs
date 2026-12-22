using System.Collections.Concurrent;
using System.Net;
using System.Text;
using System.Text.Json;
using Forge.Infrastructure.Crypto;
using Forge.Modules.Media.Domain;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules.Media;

/// <summary>
/// Forge.Modules.Media against a faked Bunny Stream API (no network): encrypted library keys and the one-time
/// webhook URL, TUS upload signatures, the untrusted webhook re-fetch, signed playback and who may watch, and delete.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class MediaTests(ApiDatabase database) : IAsyncLifetime
{
    private const string ApiKey = "bunny-api-7Qm2Lx9TzR4kVc8WbY3sHd6Fj";
    private const string TokenKey = "bunny-token-Kp4Wn8Rt2Ys6Uv0Xz3Ab5Cd";

    private readonly FakeBunny _bunny = new();
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(
            database.RuntimeConnection,
            services: services => services.AddHttpClient("forge-bunny-stream").ConfigurePrimaryHttpMessageHandler(() => _bunny));
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<(HttpStatusCode Status, JsonElement Body)> SendAsync(HttpMethod method, string path, string? token, string? json = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (token is null)
        {
            request.Json(json ?? "{}");
        }
        else if (method == HttpMethod.Get)
        {
            request.WithSession(token);
        }
        else
        {
            request.WithSessionAndCsrf(token).Json(json ?? "{}");
        }

        using var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone());
    }

    private static string Type(JsonElement body) => body.GetProperty("type").GetString()!;

    private async Task<string> ConfigureLibraryAsync(SeededSession owner)
    {
        var saved = await SendAsync(
            HttpMethod.Put, "/api/v1/media/library", owner.RawToken,
            $$"""{"libraryId":"98765","cdnHostname":"VZ-test.b-cdn.net","apiKey":"{{ApiKey}}","tokenKey":"{{TokenKey}}","enabled":true}""");
        saved.Status.Should().Be(HttpStatusCode.OK);
        return saved.Body.GetProperty("webhookUrl").GetString()!;
    }

    private async Task<JsonElement> UploadAsync(string token, string kind = "class", string visibility = "members")
    {
        var created = await SendAsync(HttpMethod.Post, "/api/v1/media/videos", token, $$"""{"title":"Mobility {{kind}}","kind":"{{kind}}","visibility":"{{visibility}}"}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        return created.Body;
    }

    [Fact]
    public async Task Library_keys_are_encrypted_masked_and_the_webhook_url_is_shown_once()
    {
        var owner = await database.SeedSessionAsync();
        var empty = await SendAsync(HttpMethod.Get, "/api/v1/media/library", owner.RawToken);
        empty.Body.GetProperty("configured").GetBoolean().Should().BeFalse();

        var missing = await SendAsync(HttpMethod.Put, "/api/v1/media/library", owner.RawToken, """{"libraryId":"98765","enabled":true}""");
        missing.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        (await SendAsync(HttpMethod.Put, "/api/v1/media/library", owner.RawToken, $$"""{"libraryId":"lib-1","apiKey":"{{ApiKey}}","tokenKey":"{{TokenKey}}"}"""))
            .Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        var foreignCdn = await SendAsync(
            HttpMethod.Put, "/api/v1/media/library", owner.RawToken, $$"""{"libraryId":"98765","cdnHostname":"tracker.example.com","apiKey":"{{ApiKey}}","tokenKey":"{{TokenKey}}"}""");
        foreignCdn.Status.Should().Be(HttpStatusCode.UnprocessableEntity, "thumbnails may only come from the Bunny CDN the CSP allows");

        var webhookUrl = await ConfigureLibraryAsync(owner);
        webhookUrl.Should().MatchRegex("/api/v1/webhooks/media/[0-9a-f]{64}$");
        var stored = await database.ScalarAsync<string>(
            "SELECT api_key_ciphertext || '|' || token_key_ciphertext || '|' || cdn_hostname FROM forge.media_libraries WHERE branch_id=@b", null, ("b", owner.BranchId));
        stored.Should().NotContain(ApiKey).And.NotContain(TokenKey).And.EndWith("|vz-test.b-cdn.net");

        var again = await SendAsync(HttpMethod.Put, "/api/v1/media/library", owner.RawToken, """{"libraryId":"98765","enabled":true}""");
        again.Body.GetProperty("webhookUrl").ValueKind.Should().Be(JsonValueKind.Null, "the token is only shown when issued");
        again.Body.GetProperty("library").GetProperty("apiKeyMask").GetString().Should().NotContain(ApiKey);
        again.Body.GetProperty("library").GetProperty("webhookConfigured").GetBoolean().Should().BeTrue();

        var manager = await database.SeedSessionAsync(new SessionSeed { Role = "manager", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        (await SendAsync(HttpMethod.Get, "/api/v1/media/library", manager.RawToken)).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Uploads_and_unknown_webhook_tokens_are_rate_limited()
    {
        var owner = await database.SeedSessionAsync();
        await ConfigureLibraryAsync(owner);
        for (var i = 0; i < 10; i++)
        {
            await UploadAsync(owner.RawToken);
        }

        var limited = await SendAsync(HttpMethod.Post, "/api/v1/media/videos", owner.RawToken, """{"title":"One too many","kind":"class"}""");
        limited.Status.Should().Be(HttpStatusCode.TooManyRequests, "each upload creates a billable Bunny video");

        // Unknown tokens share one per-address bucket (other tests in this class may already have used part of it).
        var statuses = new List<HttpStatusCode>();
        for (var i = 0; i < 11; i++)
        {
            statuses.Add((await SendAsync(HttpMethod.Post, $"/api/v1/webhooks/media/{i:x64}", null, """{"VideoGuid":"x"}""")).Status);
        }

        statuses.Should().OnlyContain(s => s == HttpStatusCode.NotFound || s == HttpStatusCode.TooManyRequests);
        statuses[^1].Should().Be(HttpStatusCode.TooManyRequests);

        // Free the shared per-address bucket so the other webhook test in this class still sees 404 for an unknown token.
        var bucket = _factory.Services.GetRequiredService<AppSecret>().Sign("rate:direct:media-webhook-miss:");
        await database.ExecuteAsync("DELETE FROM forge.auth_throttles WHERE bucket=@b", ("b", bucket));
    }

    [Fact]
    public async Task Upload_returns_a_tus_signature_and_reuses_the_branch_collection()
    {
        var owner = await database.SeedSessionAsync();
        var notConfigured = await SendAsync(HttpMethod.Post, "/api/v1/media/videos", owner.RawToken, """{"title":"Squat","kind":"exercise"}""");
        notConfigured.Status.Should().Be(HttpStatusCode.Conflict);
        Type(notConfigured.Body).Should().EndWith("media-not-configured");

        await ConfigureLibraryAsync(owner);
        var first = await UploadAsync(owner.RawToken, "exercise", "staff");
        var upload = first.GetProperty("upload");
        var videoId = upload.GetProperty("videoId").GetString()!;
        var expires = upload.GetProperty("expires").GetInt64();
        upload.GetProperty("endpoint").GetString().Should().Be("https://video.bunnycdn.com/tusupload");
        upload.GetProperty("signature").GetString().Should().Be(BunnySigning.TusSignature("98765", ApiKey, expires, videoId));
        expires.Should().BeCloseTo(DateTimeOffset.UtcNow.AddHours(2).ToUnixTimeSeconds(), 120);
        first.GetProperty("video").GetProperty("status").GetString().Should().Be("created");

        var coach = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        await UploadAsync(coach.RawToken, "exercise", "members");
        var reception = await database.SeedSessionAsync(new SessionSeed { Role = "reception", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        (await SendAsync(HttpMethod.Post, "/api/v1/media/videos", reception.RawToken, """{"title":"x","kind":"class"}""")).Status.Should().Be(HttpStatusCode.Forbidden);

        _bunny.Requests.Count(r => r.StartsWith("POST /library/98765/collections", StringComparison.Ordinal)).Should().Be(1);
        _bunny.Requests.Should().OnlyContain(r => r.EndsWith($"key={ApiKey}", StringComparison.Ordinal));
        (await SendAsync(HttpMethod.Get, "/api/v1/media/videos?kind=exercise", owner.RawToken)).Body.GetProperty("items").GetArrayLength().Should().Be(2);
    }

    [Fact]
    public async Task Webhook_payload_is_not_trusted_and_playback_is_signed_for_allowed_viewers_only()
    {
        var owner = await database.SeedSessionAsync();
        var webhookUrl = await ConfigureLibraryAsync(owner);
        var webhookPath = new Uri(webhookUrl).AbsolutePath;
        var created = await UploadAsync(owner.RawToken);
        var id = created.GetProperty("video").GetProperty("id").GetString()!;
        var bunnyId = created.GetProperty("upload").GetProperty("videoId").GetString()!;

        (await SendAsync(HttpMethod.Get, $"/api/v1/media/videos/{id}/playback", owner.RawToken)).Body.GetProperty("type").GetString().Should().EndWith("media-not-ready");
        (await SendAsync(HttpMethod.Post, "/api/v1/webhooks/media/" + new string('0', 64), null, $$"""{"VideoGuid":"{{bunnyId}}","Status":4}""")).Status
            .Should().Be(HttpStatusCode.NotFound);

        _bunny.Status[bunnyId] = 3;
        (await SendAsync(HttpMethod.Post, webhookPath, null, $$"""{"VideoLibraryId":98765,"VideoGuid":"{{bunnyId}}","Status":4}""")).Status.Should().Be(HttpStatusCode.OK);
        (await database.ScalarAsync<string>("SELECT status FROM forge.media_videos WHERE id=@i", null, ("i", id))).Should().Be("processing", "the payload's status is ignored");

        _bunny.Status[bunnyId] = 4;
        await SendAsync(HttpMethod.Post, webhookPath, null, $$"""{"VideoGuid":"{{bunnyId}}","Status":0}""");
        var list = await SendAsync(HttpMethod.Get, "/api/v1/media/videos", owner.RawToken);
        var video = list.Body.GetProperty("items")[0];
        video.GetProperty("status").GetString().Should().Be("ready");
        video.GetProperty("durationSeconds").GetInt32().Should().Be(95);
        video.GetProperty("thumbnailUrl").GetString().Should().Be($"https://vz-test.b-cdn.net/{bunnyId}/thumbnail.jpg");

        var playback = await SendAsync(HttpMethod.Get, $"/api/v1/media/videos/{id}/playback", owner.RawToken);
        playback.Status.Should().Be(HttpStatusCode.OK);
        var embed = new Uri(playback.Body.GetProperty("embedUrl").GetString()!);
        var query = System.Web.HttpUtility.ParseQueryString(embed.Query);
        embed.AbsolutePath.Should().Be($"/embed/98765/{bunnyId}");
        query["token"].Should().Be(BunnySigning.EmbedToken(TokenKey, bunnyId, long.Parse(query["expires"]!, System.Globalization.CultureInfo.InvariantCulture)));

        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Vid','Member','+919800000077',true,'active',1,now())
            """,
            ("m", memberId), ("b", owner.BranchId), ("code", "V" + Random.Shared.Next(100000, 999999)));
        var portal = await database.SeedSessionAsync(new SessionSeed { Role = "member", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        await database.ExecuteAsync("UPDATE forge.users SET member_id=@m WHERE id=@u", ("m", memberId), ("u", portal.UserId));

        var staffOnly = (await UploadAsync(owner.RawToken, "exercise", "staff")).GetProperty("video").GetProperty("id").GetString()!;
        (await SendAsync(HttpMethod.Get, "/api/v1/media/videos", portal.RawToken)).Body.GetProperty("items").GetArrayLength().Should().Be(1);
        (await SendAsync(HttpMethod.Get, $"/api/v1/media/videos/{staffOnly}/playback", portal.RawToken)).Status.Should().Be(HttpStatusCode.NotFound);
        (await SendAsync(HttpMethod.Get, $"/api/v1/media/videos/{id}/playback", portal.RawToken)).Status
            .Should().Be(HttpStatusCode.Forbidden, "on-demand classes need an active membership");

        var planId = "pln_" + Guid.NewGuid().ToString("N");
        var versionId = "plv_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES (@p,@b,'Gold','',true,1,now());
            INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
              VALUES (@v,@p,1,60,100000,'INR',true,30,'2020-01-01',now());
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
              VALUES (@s,@b,@m,@v,current_date - 30,current_date + 30,'active',100000,'INR',@u,now());
            """,
            ("p", planId), ("v", versionId), ("b", owner.BranchId), ("s", "ms_" + Guid.NewGuid().ToString("N")), ("m", memberId), ("u", owner.UserId));
        (await SendAsync(HttpMethod.Get, $"/api/v1/media/videos/{id}/playback", portal.RawToken)).Status.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Delete_removes_the_video_from_bunny_and_forge_and_reports_bunny_outages()
    {
        var owner = await database.SeedSessionAsync();
        await ConfigureLibraryAsync(owner);
        var created = await UploadAsync(owner.RawToken);
        var id = created.GetProperty("video").GetProperty("id").GetString()!;
        var bunnyId = created.GetProperty("upload").GetProperty("videoId").GetString()!;

        _bunny.FailDeletes = true;
        var outage = await SendAsync(HttpMethod.Delete, $"/api/v1/media/videos/{id}", owner.RawToken);
        outage.Status.Should().Be(HttpStatusCode.BadGateway);
        Type(outage.Body).Should().EndWith("media-unavailable");

        _bunny.FailDeletes = false;
        (await SendAsync(HttpMethod.Delete, $"/api/v1/media/videos/{id}", owner.RawToken)).Status.Should().Be(HttpStatusCode.NoContent);
        _bunny.Requests.Should().Contain(r => r.StartsWith($"DELETE /library/98765/videos/{bunnyId}", StringComparison.Ordinal));
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.media_videos WHERE id=@i", null, ("i", id))).Should().Be(0);
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.audit_events WHERE action='media.video_deleted' AND entity_id=@i", null, ("i", id))).Should().Be(1);
    }

    /// <summary>Minimal in-memory Bunny Stream: collections, videos (status per guid), get and delete.</summary>
    private sealed class FakeBunny : HttpMessageHandler
    {
        public ConcurrentQueue<string> Requests { get; } = new();

        public ConcurrentDictionary<string, int> Status { get; } = new();

        public bool FailDeletes { get; set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var path = request.RequestUri!.AbsolutePath;
            var key = request.Headers.TryGetValues("AccessKey", out var values) ? values.Single() : string.Empty;
            Requests.Enqueue($"{request.Method} {path} key={key}");
            if (request.RequestUri.Host != "video.bunnycdn.com" || key != ApiKey)
            {
                return Task.FromResult(new HttpResponseMessage(HttpStatusCode.Unauthorized));
            }

            if (request.Method == HttpMethod.Post)
            {
                var guid = Guid.NewGuid().ToString();
                Status[guid] = 0;
                return Json($$"""{"guid":"{{guid}}"}""");
            }

            var videoGuid = path[(path.LastIndexOf('/') + 1)..];
            if (request.Method == HttpMethod.Delete)
            {
                return Task.FromResult(new HttpResponseMessage(FailDeletes ? HttpStatusCode.InternalServerError : HttpStatusCode.OK));
            }

            return Status.TryGetValue(videoGuid, out var status)
                ? Json($$"""{"guid":"{{videoGuid}}","status":{{status}},"length":95,"thumbnailFileName":"thumbnail.jpg"}""")
                : Task.FromResult(new HttpResponseMessage(HttpStatusCode.NotFound));
        }

        private static Task<HttpResponseMessage> Json(string body) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent(body, Encoding.UTF8, "application/json") });
    }
}
