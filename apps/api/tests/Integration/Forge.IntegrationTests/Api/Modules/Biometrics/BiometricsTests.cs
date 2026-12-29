using System.Net;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Outbound;
using Forge.Infrastructure.Security.Supabase;
using Forge.IntegrationTests.Api.Pipeline;
using Forge.IntegrationTests.Database;
using Forge.Modules.Biometrics.Application;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;

namespace Forge.IntegrationTests.Api.Modules.Biometrics;

/// <summary>
/// The TimeWatch iDMS connector, devices, mappings and punch review served by Forge.Modules.Biometrics, restating
/// biometrics.ts for everything that does not need a live gateway: connector setup and masking, the not-configured
/// 409, device checks, revoke and reinstate, mapping list and forced removal, and punch listing and resolution.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class BiometricsTests(ApiDatabase database) : IAsyncLifetime
{
    private const string ApiKey = "Kx9mQ2vL7pZr4TbW";
    private readonly FakePasswordVerifier _passwords = new();
    private readonly SlowDoor _door = new();
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(database.RuntimeConnection, services: s =>
        {
            s.AddSingleton<IPasswordVerifier>(_passwords);
            s.AddHttpClient(OutboundHttp.ClientName).ConfigurePrimaryHttpMessageHandler(() => _door);
        });
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<(HttpStatusCode Status, JsonElement Body)> SendAsync(HttpMethod method, string path, string token, string? json = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (method == HttpMethod.Get)
        {
            request.WithSession(token);
        }
        else
        {
            request.WithSessionAndCsrf(token).Json(json ?? "{}");
        }

        var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        return (response.StatusCode, text.Length == 0 ? default : JsonDocument.Parse(text).RootElement.Clone());
    }

    private static string Detail(JsonElement body) => body.GetProperty("detail").GetString()!;

    private async Task<string> SeedMemberAsync(SeededSession owner)
    {
        var memberId = "mem_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,allow_duplicate_phone,status,version,created_at)
            VALUES (@m,@b,@code,'Bio','Member',true,'active',1,now())
            """,
            ("m", memberId), ("b", owner.BranchId), ("code", "B" + Random.Shared.Next(100000, 999999)));
        return memberId;
    }

    private Task SeedDeviceAsync(SeededSession owner, string serial) =>
        database.ExecuteAsync(
            """
            INSERT INTO forge.biometric_devices (id,branch_id,serial_number,device_name,status,last_synced_at,version,created_at)
            VALUES (@id,@b,@s,'Front desk','Online',now(),1,now())
            """,
            ("id", "bdev_" + Guid.NewGuid().ToString("N")), ("b", owner.BranchId), ("s", serial));

    private async Task<string> SeedMappingAsync(SeededSession owner, string memberId, string serial, string user)
    {
        var id = "bm_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.biometric_member_mappings (id,branch_id,member_id,device_serial,external_user_id,sync_status,created_at,updated_at)
            VALUES (@id,@b,@m,@s,@u,'synced',now(),now())
            """,
            ("id", id), ("b", owner.BranchId), ("m", memberId), ("s", serial), ("u", user));
        return id;
    }

    private async Task<string> SeedPunchAsync(SeededSession owner, string serial, string user, string status, string? memberId = null)
    {
        var id = "bp_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.biometric_punch_events (id,branch_id,device_serial,external_user_id,punch_time_raw,punch_at,member_id,ingest_status,created_at)
            VALUES (@id,@b,@s,@u,@raw,now() - interval '5 minutes',@m,@st,now())
            """,
            ("id", id), ("b", owner.BranchId), ("s", serial), ("u", user), ("raw", id), ("m", memberId), ("st", status));
        return id;
    }

    [Fact]
    public async Task Connector_requires_a_first_key_and_masks_it()
    {
        var authUserId = Guid.NewGuid();
        var owner = await database.SeedSessionAsync(new SessionSeed { AuthUserId = authUserId });
        _passwords.Accept(FakePasswordVerifier.Password, authUserId);
        var token = owner.RawToken;
        var unconfirmed = await SendAsync(
            HttpMethod.Put, "/api/v1/integrations/biometrics", token, $$"""{"baseUrl":"https://idms.example.com","apiKey":"{{ApiKey}}"}""");
        unconfirmed.Status.Should().Be(HttpStatusCode.Forbidden);
        Detail(unconfirmed.Body).Should().Be("Enter your current Owner password to authorize this sensitive action.");

        var empty = await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics", token);
        empty.Status.Should().Be(HttpStatusCode.OK);
        empty.Body.GetProperty("connector").ValueKind.Should().Be(JsonValueKind.Null);
        empty.Body.GetProperty("devices").GetArrayLength().Should().Be(0);

        var noKey = await SendAsync(HttpMethod.Put, "/api/v1/integrations/biometrics", token, """{"baseUrl":"https://idms.example.com","currentPassword":"correct horse"}""");
        noKey.Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        Detail(noKey.Body).Should().Be("An API key secret is required when setting up the biometric gateway for the first time.");

        var saved = await SendAsync(
            HttpMethod.Put, "/api/v1/integrations/biometrics", token, $$"""{"baseUrl":"https://idms.example.com","apiKey":"{{ApiKey}}","currentPassword":"correct horse"}""");
        saved.Status.Should().Be(HttpStatusCode.OK);
        var connector = saved.Body.GetProperty("connector");
        connector.GetProperty("provider").GetString().Should().Be("timewatch_idms");
        connector.GetProperty("apiKeyMask").GetString().Should().EndWith(ApiKey[^4..]).And.NotContain(ApiKey);
        connector.GetProperty("enabled").GetBoolean().Should().BeTrue();
        connector.GetProperty("allowLanHttp").GetBoolean().Should().BeFalse();
        connector.GetProperty("version").GetInt32().Should().Be(1);
        connector.TryGetProperty("apiKeyCiphertext", out _).Should().BeFalse();

        var stored = await database.ScalarAsync<string>(
            "SELECT api_key_ciphertext FROM forge.biometric_connectors WHERE branch_id=@b", null, ("b", owner.BranchId));
        stored.Should().NotContain(ApiKey);

        var disabled = await SendAsync(
            HttpMethod.Put, "/api/v1/integrations/biometrics", token, """{"baseUrl":"https://idms.example.com","enabled":false,"currentPassword":"correct horse"}""");
        disabled.Body.GetProperty("connector").GetProperty("enabled").GetBoolean().Should().BeFalse();
        disabled.Body.GetProperty("connector").GetProperty("version").GetInt32().Should().Be(2);

        var notConfigured = await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics/commands", token);
        notConfigured.Status.Should().Be(HttpStatusCode.Conflict);
        Detail(notConfigured.Body).Should().Be("Configure and enable the TimeWatch iDMS biometric connector in Settings -> Integrations first.");
        (await database.ScalarAsync<long>(
            "SELECT count(*) FROM forge.audit_events WHERE branch_id=@b AND action='biometric.connector_updated'", null, ("b", owner.BranchId)))
            .Should().Be(2);
    }

    [Fact]
    public async Task A_save_answers_before_the_door_does_and_the_door_follows()
    {
        var authUserId = Guid.NewGuid();
        var owner = await database.SeedSessionAsync(new SessionSeed { AuthUserId = authUserId });
        _passwords.Accept(FakePasswordVerifier.Password, authUserId);
        (await SendAsync(
            HttpMethod.Put, "/api/v1/integrations/biometrics", owner.RawToken, $$"""{"baseUrl":"https://idms.example.com","apiKey":"{{ApiKey}}","currentPassword":"correct horse"}"""))
            .Status.Should().Be(HttpStatusCode.OK);
        var member = await SeedMemberAsync(owner);
        var serial = "SN" + Guid.NewGuid().ToString("N")[..8];
        await SeedDeviceAsync(owner, serial);
        var mapping = await SeedMappingAsync(owner, member, serial, "77");

        var saved = await SendAsync(HttpMethod.Put, $"/api/v1/members/{member}/suspension", owner.RawToken, """{"suspended":true,"reason":"Owes money"}""");
        saved.Status.Should().Be(HttpStatusCode.OK, saved.Body.ToString());

        // The door is asked, and has not answered yet: the save above did not wait for it.
        (await _door.Asked.Task.WaitAsync(TimeSpan.FromSeconds(10))).Should().EndWith("/TimeWatchAPI/DeleteUser");
        Task<string?> SyncStatusAsync() => database.ScalarAsync<string>("SELECT sync_status FROM forge.biometric_member_mappings WHERE id=@id", null, ("id", mapping));
        (await SyncStatusAsync()).Should().Be("synced");
        _door.Answer.SetResult();
        for (var tries = 0; tries < 50 && await SyncStatusAsync() != "suspended"; tries++)
        {
            await Task.Delay(100);
        }

        (await SyncStatusAsync()).Should().Be("suspended");
    }

    /// <summary>A door gateway that says it was asked, and answers when the test lets it.</summary>
    private sealed class SlowDoor : HttpMessageHandler
    {
        public TaskCompletionSource<string> Asked { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public TaskCompletionSource Answer { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Asked.TrySetResult(request.RequestUri!.ToString());
            await Answer.Task.WaitAsync(cancellationToken);
            return new HttpResponseMessage(HttpStatusCode.OK) { Content = new StringContent("""{"Success":true,"Message":"OK","Data":[]}""") };
        }
    }

    [Fact]
    public async Task Inputs_are_validated_before_the_gateway_is_called()
    {
        var owner = await database.SeedSessionAsync();
        var token = owner.RawToken;

        Detail((await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics/commands?executed=maybe", token)).Body)
            .Should().Be("executed must be 'true' or 'false'.");
        var unknown = await SendAsync(HttpMethod.Post, "/api/v1/integrations/biometrics/devices/NOPE/commands", token, """{"command":"sync-time"}""");
        unknown.Status.Should().Be(HttpStatusCode.NotFound);
        Detail(unknown.Body).Should().Be("Biometric device not found in this branch. Run Sync Devices first.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/integrations/biometrics/device-users", token)).Body)
            .Should().Be("Provide either device serial or externalUserId to inspect TimeWatch device users.");
        Detail((await SendAsync(
                HttpMethod.Post, "/api/v1/integrations/biometrics/punches/ingest", token, """{"fromDate":"2026-02-01","toDate":"2026-01-01"}""")).Body)
            .Should().Be("toDate cannot precede fromDate.");
        (await SendAsync(HttpMethod.Post, "/api/v1/integrations/biometrics/punches/ingest", token)).Status.Should().Be(HttpStatusCode.Conflict);
        (await SendAsync(HttpMethod.Post, "/api/v1/integrations/biometrics/punches/ingest", token, "{not json")).Status
            .Should().Be(HttpStatusCode.BadRequest, "only an absent body means the defaults");
        await ThrottleTests.ShouldLimitAsync(async () => (await SendAsync(HttpMethod.Post, "/api/v1/integrations/biometrics/devices/sync", token)).Status);

        var serial = "SN" + Guid.NewGuid().ToString("N")[..8];
        await SeedDeviceAsync(owner, serial);
        Detail((await SendAsync(
                HttpMethod.Post, $"/api/v1/integrations/biometrics/devices/{serial}/commands", token, """{"command":"pull-logs","fromDate":"2026-01-01"}""")).Body)
            .Should().Be("fromDate must match 'YYYY-MM-DD HH:mm' or 'YYYY-MM-DD HH:mm:ss'.");
    }

    [Fact]
    public async Task Revoke_and_reinstate_move_the_device_and_its_mappings()
    {
        var owner = await database.SeedSessionAsync();
        var token = owner.RawToken;
        var serial = "SN" + Guid.NewGuid().ToString("N")[..8];
        await SeedDeviceAsync(owner, serial);
        var memberId = await SeedMemberAsync(owner);
        var mappingId = await SeedMappingAsync(owner, memberId, serial, "U1");

        var revoked = await SendAsync(HttpMethod.Put, $"/api/v1/integrations/biometrics/devices/{serial}/status", token, """{"status":"revoked","reason":"Stolen"}""");
        revoked.Status.Should().Be(HttpStatusCode.OK);
        revoked.Body.GetProperty("serialNumber").GetString().Should().Be(serial);
        revoked.Body.GetProperty("revoked").GetBoolean().Should().BeTrue();
        (await database.ScalarAsync<string>("SELECT sync_status FROM forge.biometric_member_mappings WHERE id=@id", null, ("id", mappingId)))
            .Should().Be("revoked");
        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/integrations/biometrics/devices/{serial}/commands", token, """{"command":"sync-time"}""")).Body)
            .Should().Be("Biometric device credential has been revoked.");
        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/integrations/biometrics/mappings/{mappingId}/resync", token)).Body)
            .Should().Be("Biometric device credential has been revoked.");

        var state = await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics", token);
        var device = state.Body.GetProperty("devices")[0];
        device.GetProperty("status").GetString().Should().Be("Revoked");
        device.GetProperty("revokedAt").ValueKind.Should().Be(JsonValueKind.String);

        var reinstated = await SendAsync(HttpMethod.Put, $"/api/v1/integrations/biometrics/devices/{serial}/status", token, """{"status":"active"}""");
        reinstated.Body.GetProperty("revoked").GetBoolean().Should().BeFalse();
        (await database.ScalarAsync<string>("SELECT sync_status FROM forge.biometric_member_mappings WHERE id=@id", null, ("id", mappingId)))
            .Should().Be("pending");
        (await SendAsync(HttpMethod.Put, "/api/v1/integrations/biometrics/devices/NOPE/status", token, """{"status":"revoked"}""")).Status.Should().Be(HttpStatusCode.NotFound);
        Detail((await SendAsync(HttpMethod.Put, $"/api/v1/integrations/biometrics/devices/{serial}/status", token, """{"status":"lost"}""")).Body).Should().Be("Invalid status.");
        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/integrations/biometrics/devices/{serial}/commands", token, """{"command":"reboot"}""")).Body).Should().Be("Invalid command.");
    }

    [Fact]
    public async Task A_device_sync_keeps_a_revoked_device_marked_revoked()
    {
        // F-14: the gateway still reports the device as online, but its revocation must stay visible.
        var owner = await database.SeedSessionAsync();
        var token = owner.RawToken;
        var serial = "SN" + Guid.NewGuid().ToString("N")[..8];
        await SeedDeviceAsync(owner, serial);
        (await SendAsync(HttpMethod.Put, $"/api/v1/integrations/biometrics/devices/{serial}/status", token, """{"status":"revoked","reason":"Stolen"}"""))
            .Status.Should().Be(HttpStatusCode.OK);

        await using var scope = await _factory.Services.CreateSystemScopeAsync();
        var unitOfWork = scope.ServiceProvider.GetRequiredService<IUnitOfWork>();
        var store = scope.ServiceProvider.GetRequiredService<IBiometricStore>();
        DeviceWrite Online(string id) => new(id, 7, serial, "Front desk", null, "Online", 3, 1, 2, null, null);
        await unitOfWork.InTransactionAsync<bool>(async ct =>
        {
            await store.UpsertDevicesAsync(owner.BranchId, [Online("bdev_ignored")], NodaTime.SystemClock.Instance.GetCurrentInstant(), ct);
            return true;
        });

        (await database.ScalarAsync<string>("SELECT status FROM forge.biometric_devices WHERE branch_id=@b AND serial_number=@s", null, ("b", owner.BranchId), ("s", serial)))
            .Should().Be("Revoked");
        (await database.ScalarAsync<int>("SELECT user_count FROM forge.biometric_devices WHERE branch_id=@b AND serial_number=@s", null, ("b", owner.BranchId), ("s", serial)))
            .Should().Be(3);
    }

    [Fact]
    public async Task Mappings_list_with_access_status_and_force_remove()
    {
        var owner = await database.SeedSessionAsync();
        var token = owner.RawToken;
        var serial = "SN" + Guid.NewGuid().ToString("N")[..8];
        await SeedDeviceAsync(owner, serial);
        var memberId = await SeedMemberAsync(owner);
        var mappingId = await SeedMappingAsync(owner, memberId, serial, "U7");

        var list = await SendAsync(HttpMethod.Get, $"/api/v1/integrations/biometrics/mappings?serial={serial}", token);
        list.Status.Should().Be(HttpStatusCode.OK);
        var item = list.Body.GetProperty("items")[0];
        item.GetProperty("id").GetString().Should().Be(mappingId);
        item.GetProperty("memberName").GetString().Should().Be("Bio Member");
        item.GetProperty("accessStatus").GetString().Should().Be("none");
        item.GetProperty("deviceName").GetString().Should().Be("Front desk");
        item.GetProperty("externalUserId").GetString().Should().Be("U7");
        (await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics/mappings?memberId=nobody", token)).Body
            .GetProperty("items").GetArrayLength().Should().Be(0);
        (await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics/mappings?other=1", token)).Status
            .Should().Be(HttpStatusCode.BadRequest);

        var removed = await SendAsync(HttpMethod.Delete, $"/api/v1/integrations/biometrics/mappings/{mappingId}?force=true", token);
        removed.Status.Should().Be(HttpStatusCode.OK);
        removed.Body.GetProperty("deleted").GetBoolean().Should().BeTrue();
        removed.Body.GetProperty("id").GetString().Should().Be(mappingId);
        (await database.ScalarAsync<string>(
            "SELECT external_user_id FROM forge.biometric_user_removals WHERE branch_id=@b AND device_serial=@s", null, ("b", owner.BranchId), ("s", serial)))
            .Should().Be("U7", "a forced removal leaves the person on the device until the job takes them off");
        var again = await SendAsync(HttpMethod.Delete, $"/api/v1/integrations/biometrics/mappings/{mappingId}?force=true", token);
        again.Status.Should().Be(HttpStatusCode.NotFound);
        Detail(again.Body).Should().Be("Biometric member mapping not found.");
    }

    [Fact]
    public async Task Mappings_page_without_gaps_when_a_bulk_update_gave_them_one_timestamp()
    {
        var owner = await database.SeedSessionAsync();
        var token = owner.RawToken;
        var serial = "SN" + Guid.NewGuid().ToString("N")[..8];
        await SeedDeviceAsync(owner, serial);
        var ids = new List<string>();
        for (var i = 0; i < 5; i++)
        {
            ids.Add(await SeedMappingAsync(owner, await SeedMemberAsync(owner), serial, $"P{i}"));
        }

        await database.ExecuteAsync("UPDATE forge.biometric_member_mappings SET updated_at='2026-12-01T10:00:00.123456Z' WHERE branch_id=@b", ("b", owner.BranchId));
        await database.ExecuteAsync("UPDATE forge.biometric_member_mappings SET sync_status='failed' WHERE id=@id", ("id", ids[3]));

        var url = "/api/v1/integrations/biometrics/mappings?limit=2";
        var seen = new List<string>();
        string? cursor = null;
        do
        {
            var page = await SendAsync(HttpMethod.Get, cursor is null ? url : $"{url}&cursor={cursor}", token);
            page.Status.Should().Be(HttpStatusCode.OK);
            seen.AddRange(page.Body.GetProperty("items").EnumerateArray().Select(m => m.GetProperty("id").GetString()!));
            cursor = page.Body.GetProperty("nextCursor").GetString();
        }
        while (cursor is not null && seen.Count < 10);

        seen.Should().BeEquivalentTo(ids).And.OnlyHaveUniqueItems();

        var failed = await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics/mappings?status=failed", token);
        failed.Body.GetProperty("items").EnumerateArray().Single().GetProperty("id").GetString().Should().Be(ids[3]);
        var search = await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics/mappings?q=p4", token);
        search.Body.GetProperty("items").EnumerateArray().Single().GetProperty("externalUserId").GetString().Should().Be("P4");
        var firstPage = await SendAsync(HttpMethod.Get, url, token);
        var mismatched = await SendAsync(HttpMethod.Get, $"{url}&status=failed&cursor={firstPage.Body.GetProperty("nextCursor").GetString()}", token);
        mismatched.Status.Should().Be(HttpStatusCode.BadRequest);
        (await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics/mappings?status=nope", token)).Status.Should().Be((HttpStatusCode)422);
    }

    [Fact]
    public async Task Ingest_member_locks_block_a_desk_check_in_lock_on_the_same_member()
    {
        var owner = await database.SeedSessionAsync();
        var memberId = await SeedMemberAsync(owner);
        await using var scope = await _factory.Services.CreateSystemScopeAsync();
        var unitOfWork = scope.ServiceProvider.GetRequiredService<IUnitOfWork>();
        var store = scope.ServiceProvider.GetRequiredService<IBiometricStore>();

        await unitOfWork.InTransactionAsync<bool>(async ct =>
        {
            await store.LockMembersAsync(owner.BranchId, [memberId], ct);
            var desk = () => database.ScalarAsync<string>("SELECT id FROM forge.members WHERE id=@m FOR UPDATE NOWAIT", null, ("m", memberId));
            (await desk.Should().ThrowAsync<PostgresException>()).Which.SqlState.Should().Be("55P03");
            return true;
        });
    }

    [Fact]
    public async Task Punches_list_by_review_status_and_resolve()
    {
        var owner = await database.SeedSessionAsync();
        var token = owner.RawToken;
        var serial = "SN" + Guid.NewGuid().ToString("N")[..8];
        await SeedDeviceAsync(owner, serial);
        var memberId = await SeedMemberAsync(owner);
        var unmapped = await SeedPunchAsync(owner, serial, "U9", "unmapped");
        var skewed = await SeedPunchAsync(owner, serial, "U9", "clock_skew_review");
        await SeedPunchAsync(owner, serial, "U8", "admitted", memberId);

        var review = await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics/punches?status=needs_review", token);
        review.Status.Should().Be(HttpStatusCode.OK);
        review.Body.GetProperty("items").EnumerateArray().Select(p => p.GetProperty("id").GetString())
            .Should().BeEquivalentTo([unmapped, skewed]);
        (await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics/punches?status=all&limit=2", token)).Body
            .GetProperty("items").GetArrayLength().Should().Be(2);
        var admitted = (await SendAsync(HttpMethod.Get, "/api/v1/integrations/biometrics/punches?status=admitted", token)).Body.GetProperty("items")[0];
        admitted.GetProperty("memberName").GetString().Should().Be("Bio Member");
        admitted.GetProperty("deviceName").GetString().Should().Be("Front desk");

        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/integrations/biometrics/punches/{skewed}/resolve", token, """{"action":"admit"}""")).Body)
            .Should().Be("Invalid action.");
        var dismissed = await SendAsync(HttpMethod.Post, $"/api/v1/integrations/biometrics/punches/{skewed}/resolve", token, """{"action":"dismiss"}""");
        dismissed.Status.Should().Be(HttpStatusCode.OK);
        dismissed.Body.GetProperty("ingestStatus").GetString().Should().Be("dismissed");
        dismissed.Body.GetProperty("attendanceId").ValueKind.Should().Be(JsonValueKind.Null);
        var handled = await SendAsync(HttpMethod.Post, $"/api/v1/integrations/biometrics/punches/{skewed}/resolve", token, """{"action":"dismiss"}""");
        handled.Status.Should().Be(HttpStatusCode.Conflict);
        Detail(handled.Body).Should().Be("Punch event has already been handled (dismissed).");

        Detail((await SendAsync(HttpMethod.Post, $"/api/v1/integrations/biometrics/punches/{unmapped}/resolve", token, """{"action":"admit_override"}""")).Body)
            .Should().Be("Select a Forge member to admit this punch.");
        Detail((await SendAsync(
                HttpMethod.Post, $"/api/v1/integrations/biometrics/punches/{unmapped}/resolve", token, $$"""{"action":"assign_and_admit","memberId":"{{memberId}}"}""")).Body)
            .Should().Be("Member has no active membership covering this punch date. Use Management Override with a reason.");
        Detail((await SendAsync(
                HttpMethod.Post, $"/api/v1/integrations/biometrics/punches/{unmapped}/resolve", token, $$"""{"action":"admit_override","memberId":"{{memberId}}","reason":"no"}""")).Body)
            .Should().Be("A documented reason is required for override admission.");

        var previous = await SeedMemberAsync(owner);
        var stale = await SeedMappingAsync(owner, previous, serial, "U9");
        await database.ExecuteAsync(
            "UPDATE forge.biometric_member_mappings SET sync_status='synced',access_from=now(),access_to=now()+interval '30 days',last_error='old' WHERE id=@id",
            ("id", stale));
        var resolved = await SendAsync(
            HttpMethod.Post,
            $"/api/v1/integrations/biometrics/punches/{unmapped}/resolve",
            token,
            $$"""{"action":"admit_override","memberId":"{{memberId}}","reason":"Forgot the card"}""");
        resolved.Status.Should().Be(HttpStatusCode.OK);
        resolved.Body.GetProperty("ingestStatus").GetString().Should().Be("resolved");
        resolved.Body.GetProperty("memberId").GetString().Should().Be(memberId);
        var attendanceId = resolved.Body.GetProperty("attendanceId").GetString();
        (await database.ScalarAsync<string>("SELECT source || ':' || override_reason FROM forge.attendance WHERE id=@id", null, ("id", attendanceId)))
            .Should().Be("biometric:Forgot the card");
        (await database.ScalarAsync<string>(
            "SELECT member_id FROM forge.biometric_member_mappings WHERE branch_id=@b AND device_serial=@s AND external_user_id='U9'",
            null,
            ("b", owner.BranchId),
            ("s", serial))).Should().Be(memberId);
        (await database.ScalarAsync<string>(
            "SELECT sync_status || ':' || (access_from IS NULL AND access_to IS NULL AND last_error IS NULL) FROM forge.biometric_member_mappings WHERE id=@id",
            null,
            ("id", stale))).Should().Be("pending:true", "the previous member's door window must not carry over");
    }
}
