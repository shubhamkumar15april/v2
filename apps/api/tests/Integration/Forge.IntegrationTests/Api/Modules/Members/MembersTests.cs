using System.Globalization;
using System.Net;
using System.Text.Json;
using Forge.Infrastructure.Security.Supabase;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules.Members;

/// <summary>
/// members.ts served by Forge.Modules.Members: create with duplicate-phone rules, keyset list with access status,
/// detail with ETag, If-Match edits, trainer assignment, history, export, delete-check, delete and anonymize.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class MembersTests(ApiDatabase database) : IAsyncLifetime
{
    private readonly FakePasswordVerifier _passwords = new();
    private ForgeApiFactory _factory = null!;
    private HttpClient _client = null!;

    public ValueTask InitializeAsync()
    {
        _factory = new ForgeApiFactory(database.RuntimeConnection, services: s => s.AddSingleton<IPasswordVerifier>(_passwords));
        _client = _factory.CreateApiClient();
        return ValueTask.CompletedTask;
    }

    public async ValueTask DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<(HttpStatusCode Status, JsonElement Body, HttpResponseMessage Response, string Text)> SendAsync(
        HttpMethod method, string path, string token, string? json = null, string? ifMatch = null, string? idempotencyKey = null)
    {
        using var request = new HttpRequestMessage(method, path);
        if (idempotencyKey is not null)
        {
            request.Headers.Add("Idempotency-Key", idempotencyKey);
        }

        if (method == HttpMethod.Get)
        {
            request.WithSession(token);
        }
        else
        {
            request.WithSessionAndCsrf(token).Json(json ?? "{}");
        }

        if (ifMatch is not null)
        {
            request.Headers.TryAddWithoutValidation("If-Match", ifMatch);
        }

        var response = await _client.SendAsync(request);
        var text = await response.Content.ReadAsStringAsync();
        var body = text.Length == 0 || !(response.Content.Headers.ContentType?.MediaType ?? string.Empty).Contains("json", StringComparison.Ordinal)
            ? default
            : JsonDocument.Parse(text).RootElement.Clone();
        return (response.StatusCode, body, response, text);
    }

    private static string Detail(JsonElement body) => body.GetProperty("detail").GetString()!;

    private static string Code(JsonElement body) => body.GetProperty("type").GetString()!.Split('/')[^1];

    private static string Phone() => "+9198" + Random.Shared.Next(10_000_000, 99_999_999).ToString(System.Globalization.CultureInfo.InvariantCulture);

    private async Task<string> SeedMembershipAsync(string branchId, string userId, string memberId, string status, string start, string end)
    {
        var plan = "pln_" + Guid.NewGuid().ToString("N");
        var version = "plv_" + Guid.NewGuid().ToString("N");
        var membership = "ms_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            """
            INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at) VALUES (@p,@b,'Gold','',true,1,now());
            INSERT INTO forge.plan_versions (id,plan_id,version_no,duration_days,price_minor,currency,freeze_allowed,max_freeze_days,effective_from,created_at)
              VALUES (@v,@p,1,30,100000,'INR',true,30,'2020-01-01',now());
            INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
              VALUES (@m,@b,@mem,@v,@s::date,@e::date,@st,100000,'INR',@u,now());
            """,
            ("p", plan), ("b", branchId), ("v", version), ("m", membership), ("mem", memberId), ("s", start), ("e", end), ("st", status), ("u", userId));
        return membership;
    }

    [Fact]
    public async Task Desk_creates_a_member_and_duplicate_phones_need_an_owner_override()
    {
        var (desk, _, _) = await database.CreateSessionAsync("reception");
        var phone = Phone();
        var created = await SendAsync(HttpMethod.Post, "/api/v1/members", desk, $$"""{"firstName":" Asha ","lastName":"Rao","phone":"{{phone}}","email":"Asha@Example.com"}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        var id = created.Body.GetProperty("id").GetString()!;
        created.Response.Headers.Location!.ToString().Should().Be($"/api/v1/members/{id}");
        created.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        var code = created.Body.GetProperty("memberCode").GetString()!;
        code.Should().MatchRegex("^M-[0-9]{6,}$");
        created.Body.GetProperty("firstName").GetString().Should().Be("Asha");
        created.Body.GetProperty("email").GetString().Should().Be("asha@example.com");
        created.Body.GetProperty("status").GetString().Should().Be("active");

        var duplicate = await SendAsync(HttpMethod.Post, "/api/v1/members", desk, $$"""{"firstName":"B","lastName":"C","phone":"{{phone}}","email":"b@example.com"}""");
        duplicate.Status.Should().Be(HttpStatusCode.Conflict);
        Code(duplicate.Body).Should().Be("duplicate-phone");
        Detail(duplicate.Body).Should().Be($"Phone already belongs to member {code}.");

        var notOwner = await SendAsync(HttpMethod.Post, "/api/v1/members", desk, $$"""{"firstName":"B","lastName":"C","phone":"{{phone}}","email":"b@example.com","allowDuplicatePhone":true,"duplicatePhoneReason":"twin"}""");
        notOwner.Status.Should().Be(HttpStatusCode.Forbidden);
        Detail(notOwner.Body).Should().Be("Only Owners may override duplicate phone checks.");

        Detail((await SendAsync(HttpMethod.Post, "/api/v1/members", desk, $$"""{"firstName":"B","lastName":"C","phone":"{{Phone()}}","email":"nope"}""")).Body)
            .Should().Be("Enter a valid email address.");
        Detail((await SendAsync(HttpMethod.Post, "/api/v1/members", desk, """{"lastName":"C"}""")).Body)
            .Should().Be("firstName is required and must be at most 120 characters.");
        (await database.ScalarAsync<string>("SELECT action FROM forge.audit_events WHERE entity_id=@id", null, ("id", id))).Should().Be("member.created");
    }

    [Fact]
    public async Task Member_codes_ascend_across_branches_and_never_repeat()
    {
        var (first, _, _) = await database.CreateSessionAsync("reception");
        var (second, _, _) = await database.CreateSessionAsync("reception");
        var codes = new List<string>();
        foreach (var token in new[] { first, second, first })
        {
            var created = await SendAsync(HttpMethod.Post, "/api/v1/members", token, $$"""{"firstName":"Code","lastName":"Check","phone":"{{Phone()}}","email":"t@example.com"}""");
            created.Status.Should().Be(HttpStatusCode.Created);
            codes.Add(created.Body.GetProperty("memberCode").GetString()!);
        }

        codes.Should().OnlyHaveUniqueItems();
        codes.Select(c => int.Parse(c[2..], CultureInfo.InvariantCulture)).Should().BeInAscendingOrder();
    }

    [Fact]
    public async Task A_retried_create_with_the_same_idempotency_key_replays_the_first_member()
    {
        var (desk, _, branchId) = await database.CreateSessionAsync("reception");
        var key = Guid.NewGuid().ToString();
        var body = $$"""{"firstName":"Retry","lastName":"Once","phone":"{{Phone()}}","email":"t@example.com"}""";
        var first = await SendAsync(HttpMethod.Post, "/api/v1/members", desk, body, idempotencyKey: key);
        var second = await SendAsync(HttpMethod.Post, "/api/v1/members", desk, body, idempotencyKey: key);
        first.Status.Should().Be(HttpStatusCode.Created);
        second.Status.Should().Be(HttpStatusCode.Created);
        var id = first.Body.GetProperty("id").GetString()!;
        second.Body.GetProperty("id").GetString().Should().Be(id);
        second.Body.GetProperty("memberCode").GetString().Should().Be(first.Body.GetProperty("memberCode").GetString());
        second.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        second.Response.Headers.Location!.ToString().Should().Be($"/api/v1/members/{id}");
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.members WHERE branch_id=@b AND first_name='Retry'", null, ("b", branchId)))
            .Should().Be(1);

        var changed = await SendAsync(HttpMethod.Post, "/api/v1/members", desk, """{"firstName":"Other","lastName":"Once"}""", idempotencyKey: key);
        changed.Status.Should().Be(HttpStatusCode.Conflict);
        Code(changed.Body).Should().Be("idempotency-conflict");

        var fresh = await SendAsync(HttpMethod.Post, "/api/v1/members", desk, $$"""{"firstName":"Retry","lastName":"Once","phone":"{{Phone()}}","email":"t@example.com"}""");
        fresh.Status.Should().Be(HttpStatusCode.Created);
        fresh.Body.GetProperty("id").GetString().Should().NotBe(id);
    }

    [Fact]
    public async Task List_pages_by_id_and_its_sql_access_status_matches_the_csharp_rule()
    {
        var (owner, userId, branchId) = await database.CreateSessionAsync();
        var ids = new List<string>();
        for (var i = 0; i < 6; i++)
        {
            var body = (await SendAsync(HttpMethod.Post, "/api/v1/members", owner, $$"""{"firstName":"Member{{i}}","lastName":"Test","phone":"{{Phone()}}","email":"t@example.com"}""")).Body;
            ids.Add(body.GetProperty("id").GetString()!);
        }

        await SeedMembershipAsync(branchId, userId, ids[0], "active", "2000-01-01", "2999-12-31");
        await SeedMembershipAsync(branchId, userId, ids[1], "frozen", "2000-01-01", "2999-12-31");
        await SeedMembershipAsync(branchId, userId, ids[2], "scheduled", "2999-01-01", "2999-12-31");
        await SeedMembershipAsync(branchId, userId, ids[3], "expired", "2000-01-01", "2000-01-31");
        await SeedMembershipAsync(branchId, userId, ids[4], "cancelled", "2000-01-01", "2000-01-31");

        var listed = new Dictionary<string, string>();
        var ends = new Dictionary<string, string?>();
        string? cursor = null;
        var pages = 0;
        do
        {
            var page = await SendAsync(HttpMethod.Get, $"/api/v1/members?limit=4{(cursor is null ? string.Empty : "&cursor=" + Uri.EscapeDataString(cursor))}", owner);
            page.Status.Should().Be(HttpStatusCode.OK);
            foreach (var item in page.Body.GetProperty("items").EnumerateArray())
            {
                listed[item.GetProperty("id").GetString()!] = item.GetProperty("accessStatus").GetString()!;
                item.GetProperty("displayName").GetString().Should().EndWith(" Test");
                ends[item.GetProperty("id").GetString()!] = item.GetProperty("membershipEndsOn").GetString();
                item.GetProperty("trainerName").ValueKind.Should().Be(JsonValueKind.Null);
                item.GetProperty("outstandingMinor").GetInt64().Should().Be(0);
            }

            cursor = page.Body.GetProperty("nextCursor").ValueKind == JsonValueKind.Null ? null : page.Body.GetProperty("nextCursor").GetString();
            pages++;
        }
        while (cursor is not null);

        pages.Should().Be(2);
        listed.Keys.Should().BeEquivalentTo(ids);
        foreach (var id in ids)
        {
            var detail = await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}", owner);
            detail.Body.GetProperty("accessStatus").GetString().Should().Be(listed[id], "the list's SQL expression and IMemberAccessStatusReader agree");
        }

        ids.Select(id => ends[id]).Should().Equal(["2999-12-31", "2999-12-31", "2999-12-31", "2000-01-31", null, null], "a cancelled plan has no end date to show");
        listed[ids[0]].Should().Be("active");
        listed[ids[1]].Should().Be("frozen");
        listed[ids[2]].Should().Be("scheduled");
        listed[ids[3]].Should().Be("expired");
        listed[ids[4]].Should().Be("expired");
        listed[ids[5]].Should().Be("none");

        var frozen = await SendAsync(HttpMethod.Get, "/api/v1/members?status=FROZEN", owner);
        frozen.Body.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("id").GetString()).Should().Equal(ids[1]);
        foreach (var status in new[] { "active", "frozen", "scheduled", "expired", "none" })
        {
            var filtered = await SendAsync(HttpMethod.Get, $"/api/v1/members?status={status}", owner);
            filtered.Body.GetProperty("items").EnumerateArray().ToDictionary(i => i.GetProperty("id").GetString()!, i => i.GetProperty("accessStatus").GetString())
                .Should().BeEquivalentTo(listed.Where(m => m.Value == status).ToDictionary(), "the filter's own condition agrees with the listed status");
        }

        var notActive = await SendAsync(HttpMethod.Get, "/api/v1/members?status=not_active", owner);
        notActive.Body.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("id").GetString())
            .Should().BeEquivalentTo([ids[1], ids[3], ids[4], ids[5]], "frozen, expired and no plan");
        await database.ExecuteAsync("UPDATE forge.members SET status='inactive' WHERE id=@m", ("m", ids[5]));
        notActive = await SendAsync(HttpMethod.Get, "/api/v1/members?status=not_active", owner);
        notActive.Body.GetProperty("items").GetArrayLength().Should().Be(4, "a member who left is inactive too");
        await database.ExecuteAsync("UPDATE forge.members SET status='active' WHERE id=@m", ("m", ids[5]));
        (await SendAsync(HttpMethod.Get, "/api/v1/members?status=gone", owner)).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        var search = await SendAsync(HttpMethod.Get, "/api/v1/members?q=member3", owner);
        search.Body.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("id").GetString()).Should().Equal(ids[3]);

        var first = await SendAsync(HttpMethod.Get, "/api/v1/members?limit=2", owner);
        var mismatched = await SendAsync(
            HttpMethod.Get, $"/api/v1/members?limit=2&status=active&cursor={Uri.EscapeDataString(first.Body.GetProperty("nextCursor").GetString()!)}", owner);
        mismatched.Status.Should().Be(HttpStatusCode.BadRequest);
        Detail(mismatched.Body).Should().Be("Malformed or filter-mismatched pagination cursor.");
        (await SendAsync(HttpMethod.Get, "/api/v1/members?bogus=1", owner)).Status.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Trainers_see_a_members_plan_but_no_money()
    {
        var owner = await database.SeedSessionAsync();
        var id = (await SendAsync(HttpMethod.Post, "/api/v1/members", owner.RawToken, $$"""{"firstName":"Ravi","lastName":"K","phone":"{{Phone()}}","email":"t@example.com"}""")).Body.GetProperty("id").GetString()!;
        await SeedMembershipAsync(owner.BranchId, owner.UserId, id, "active", "2000-01-01", "2999-12-31");
        var trainerId = "trn_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            "INSERT INTO forge.trainers (id,branch_id,name,specialty,status,version,created_at) VALUES (@t,@b,'Coach','Strength','active',1,now())",
            ("t", trainerId), ("b", owner.BranchId));
        await SendAsync(HttpMethod.Patch, $"/api/v1/members/{id}", owner.RawToken, $$"""{"trainerId":"{{trainerId}}"}""", "\"1\"");
        var coach = await database.SeedSessionAsync(new SessionSeed { Role = "trainer", ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        await database.ExecuteAsync("UPDATE forge.users SET trainer_id=@t WHERE id=@u", ("t", trainerId), ("u", coach.UserId));

        var seen = await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}", coach.RawToken);
        seen.Status.Should().Be(HttpStatusCode.OK);
        seen.Body.TryGetProperty("outstandingMinor", out _).Should().BeFalse();
        seen.Body.GetProperty("memberships")[0].GetProperty("planName").GetString().Should().Be("Gold");
        seen.Body.GetProperty("memberships")[0].TryGetProperty("priceMinor", out _).Should().BeFalse();
        (await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}", owner.RawToken)).Body.GetProperty("memberships")[0].TryGetProperty("priceMinor", out _).Should().BeTrue();
    }

    [Theory]
    [InlineData("owner", true)]
    [InlineData("manager", true)]
    [InlineData("reception", true)]
    [InlineData("trainer", false)]
    public async Task Only_trainers_get_no_phone_email_or_notes_and_cannot_search_by_them(string role, bool visible)
    {
        var owner = await database.SeedSessionAsync();
        var phone = Phone();
        var created = await SendAsync(
            HttpMethod.Post, "/api/v1/members", owner.RawToken, $$"""{"firstName":"Ravi","lastName":"Kumar","phone":"{{phone}}","email":"ravi.private@example.com","notes":"Pays late","details":{"emergencyName":"Sunita Kumar"} }""");
        created.Status.Should().Be(HttpStatusCode.Created);
        var id = created.Body.GetProperty("id").GetString()!;
        var code = (await database.ScalarAsync<string>("SELECT member_code FROM forge.members WHERE id=@m", null, ("m", id)))!;
        var trainerId = "trn_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            "INSERT INTO forge.trainers (id,branch_id,name,specialty,status,version,created_at) VALUES (@t,@b,'Coach','Strength','active',1,now())",
            ("t", trainerId), ("b", owner.BranchId));
        await SendAsync(HttpMethod.Patch, $"/api/v1/members/{id}", owner.RawToken, $$"""{"trainerId":"{{trainerId}}"}""", "\"1\"");
        await database.ExecuteAsync("UPDATE forge.members SET duplicate_phone_reason='Phone of Sunita Kumar' WHERE id=@m", ("m", id));
        var actor = await database.SeedSessionAsync(new SessionSeed { Role = role, ActiveBranch = owner.BranchId, ExtraBranches = [owner.BranchId] });
        if (role == "trainer")
        {
            await database.ExecuteAsync("UPDATE forge.users SET trainer_id=@t WHERE id=@u", ("t", trainerId), ("u", actor.UserId));
        }

        void Contact(JsonElement member, string field, string value)
        {
            var seen = member.GetProperty(field);
            (seen.ValueKind == JsonValueKind.Null ? null : seen.GetString()).Should().Be(visible ? value : null, $"{role} reading {field}");
        }

        async Task<JsonElement[]> SearchAsync(string text)
        {
            var found = await SendAsync(HttpMethod.Get, $"/api/v1/members?q={Uri.EscapeDataString(text)}", actor.RawToken);
            found.Status.Should().Be(HttpStatusCode.OK);
            return [.. found.Body.GetProperty("items").EnumerateArray()];
        }

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}", actor.RawToken);
        var workspace = await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}?include=trainers,plans", actor.RawToken);
        foreach (var member in new[] { detail.Body, workspace.Body })
        {
            Contact(member, "phone", phone);
            Contact(member, "email", "ravi.private@example.com");
            Contact(member, "notes", "Pays late");
            Contact(member, "duplicatePhoneReason", "Phone of Sunita Kumar");
            member.GetProperty("details").ValueKind.Should().Be(visible ? JsonValueKind.Object : JsonValueKind.Null);
        }

        if (!visible)
        {
            workspace.Text.Should().NotContain(phone).And.NotContain("ravi.private").And.NotContain("Pays late").And.NotContain("Sunita");
        }

        foreach (var text in new[] { "Ravi", "Ravi Kumar", code })
        {
            var row = (await SearchAsync(text)).Should().ContainSingle(text).Subject;
            Contact(row, "phone", phone);
            row.GetProperty("trainerName").GetString().Should().Be("Coach");
            row.GetProperty("outstandingMinor").ValueKind.Should().Be(visible ? JsonValueKind.Number : JsonValueKind.Null, $"{role} reading the balance");
        }

        foreach (var text in new[] { phone, phone[^6..], "ravi.private", "example.com" })
        {
            (await SearchAsync(text)).Should().HaveCount(visible ? 1 : 0, $"{role} searching {text}");
        }
    }

    [Fact]
    public async Task Detail_edit_trainer_and_history_follow_the_bff()
    {
        var (owner, userId, branchId) = await database.CreateSessionAsync();
        var id = (await SendAsync(HttpMethod.Post, "/api/v1/members", owner, $$"""{"firstName":"Ravi","lastName":"K","phone":"{{Phone()}}","email":"t@example.com"}""")).Body.GetProperty("id").GetString()!;
        await SeedMembershipAsync(branchId, userId, id, "active", "2000-01-01", "2999-12-31");

        var detail = await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}", owner);
        detail.Status.Should().Be(HttpStatusCode.OK);
        detail.Response.Headers.ETag!.Tag.Should().Be("\"1\"");
        detail.Body.GetProperty("outstandingMinor").GetInt64().Should().Be(0);
        detail.Body.GetProperty("currency").GetString().Should().NotBeNullOrEmpty();
        detail.Body.GetProperty("memberships").GetArrayLength().Should().Be(1);
        detail.Body.GetProperty("memberships")[0].GetProperty("planName").GetString().Should().Be("Gold");
        detail.Body.GetProperty("recentAttendance").GetArrayLength().Should().Be(0);

        (await SendAsync(HttpMethod.Patch, $"/api/v1/members/{id}", owner, """{"notes":"x"}""")).Status.Should().Be((HttpStatusCode)428);
        (await SendAsync(HttpMethod.Patch, $"/api/v1/members/{id}", owner, """{"notes":"x"}""", "\"9\"")).Status.Should().Be(HttpStatusCode.PreconditionFailed);
        var patched = await SendAsync(HttpMethod.Patch, $"/api/v1/members/{id}", owner, """{"lastName":"Kumar","notes":""}""", "\"1\"");
        patched.Status.Should().Be(HttpStatusCode.OK);
        patched.Body.GetProperty("lastName").GetString().Should().Be("Kumar");
        patched.Body.GetProperty("notes").ValueKind.Should().Be(JsonValueKind.Null);
        patched.Body.GetProperty("version").GetInt32().Should().Be(2);
        patched.Response.Headers.ETag!.Tag.Should().Be("\"2\"");

        var trainerId = "trn_" + Guid.NewGuid().ToString("N");
        await database.ExecuteAsync(
            "INSERT INTO forge.trainers (id,branch_id,name,specialty,status,version,created_at) VALUES (@t,@b,'Coach','Strength','active',1,now())",
            ("t", trainerId), ("b", branchId));
        Detail((await SendAsync(HttpMethod.Patch, $"/api/v1/members/{id}", owner, """{"trainerId":"trn_missing"}""", "\"2\"")).Body).Should().Be("Trainer not found.");
        var assigned = await SendAsync(HttpMethod.Patch, $"/api/v1/members/{id}", owner, $$"""{"trainerId":"{{trainerId}}"}""", "\"2\"");
        assigned.Status.Should().Be(HttpStatusCode.OK, assigned.Text);
        assigned.Body.GetProperty("version").GetInt32().Should().Be(3);
        var history = (await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}", owner)).Body.GetProperty("trainerHistory");
        history[0].GetProperty("trainerName").GetString().Should().Be("Coach");
        history[0].GetProperty("assignedTo").ValueKind.Should().Be(JsonValueKind.Null);

        var membershipHistory = await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}/history", owner);
        membershipHistory.Body.GetProperty("memberships").GetArrayLength().Should().Be(1);
        membershipHistory.Body.GetProperty("events").GetArrayLength().Should().Be(0);

        var (other, _, _) = await database.CreateSessionAsync();
        (await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}", other)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Export_delete_check_and_delete_are_owner_only_with_step_up()
    {
        var authUserId = Guid.NewGuid();
        var (owner, userId, branchId) = await database.CreateSessionAsync(authUserId: authUserId);
        _passwords.Accept("correct horse", authUserId);
        var created = (await SendAsync(HttpMethod.Post, "/api/v1/members", owner, $$"""{"firstName":"Del","lastName":"Me","phone":"{{Phone()}}","email":"t@example.com"}""")).Body;
        var id = created.GetProperty("id").GetString()!;
        var code = created.GetProperty("memberCode").GetString()!;

        var json = await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}/export", owner);
        json.Body.GetProperty("member").GetProperty("memberCode").GetString().Should().Be(code);
        var csv = await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}/export?format=CSV", owner);
        csv.Response.Content.Headers.ContentType!.MediaType.Should().Be("text/csv");
        csv.Text.Should().StartWith("\"Category\",\"Id\",\"Detail\",\"Date\"\r\n");

        var check = await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}/delete-check", owner);
        check.Body.GetProperty("eligibleForHardDelete").GetBoolean().Should().BeTrue();
        check.Body.GetProperty("blockers").GetArrayLength().Should().Be(0);

        var (desk, _, _) = await database.CreateSessionAsync("reception");
        (await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}/delete-check", desk)).Status.Should().Be(HttpStatusCode.Forbidden);

        var shortReason = await SendAsync(HttpMethod.Delete, $"/api/v1/members/{id}", owner, """{"reason":"short","confirmationText":"x"}""", "\"1\"");
        Detail(shortReason.Body).Should().Be("Deletion reason must be at least 10 characters.");
        (await SendAsync(HttpMethod.Delete, $"/api/v1/members/{id}", owner, """{"reason":"duplicate record","confirmationText":"x"}""")).Status
            .Should().Be((HttpStatusCode)428);
        var wrongText = await SendAsync(
            HttpMethod.Delete, $"/api/v1/members/{id}", owner, """{"reason":"duplicate record","confirmationText":"x","currentPassword":"correct horse"}""", "\"1\"");
        Detail(wrongText.Body).Should().Be($"Confirmation text must match DELETE {code}.");

        await SeedMembershipAsync(branchId, userId, id, "expired", "2000-01-01", "2000-01-31");
        var blocked = await SendAsync(
            HttpMethod.Delete, $"/api/v1/members/{id}", owner, $$"""{"reason":"duplicate record","confirmationText":"DELETE {{code}}","currentPassword":"correct horse"}""", "\"1\"");
        Code(blocked.Body).Should().Be("member-has-ledger-history");
        await database.ExecuteAsync("DELETE FROM forge.memberships WHERE member_id=@m", ("m", id));
        await database.ExecuteAsync(
            """
            INSERT INTO forge.biometric_devices (id,branch_id,serial_number,device_name,last_synced_at,created_at) VALUES (@b,@b,@b,'Door',now(),now());
            INSERT INTO forge.biometric_member_mappings (id,branch_id,member_id,device_serial,external_user_id,sync_status,created_at,updated_at)
              VALUES (@m,@b,@m,@b,'77','synced',now(),now());
            """,
            ("b", branchId), ("m", id));

        var deleted = await SendAsync(
            HttpMethod.Delete, $"/api/v1/members/{id}", owner, $$"""{"reason":"duplicate record","confirmationText":"DELETE {{code}}","currentPassword":"correct horse"}""", "\"1\"");
        deleted.Status.Should().Be(HttpStatusCode.OK);
        deleted.Body.GetProperty("deleted").GetBoolean().Should().BeTrue();
        (await database.ScalarAsync<long>("SELECT count(*) FROM forge.members WHERE id=@m", null, ("m", id))).Should().Be(0);
        (await database.ScalarAsync<string>("SELECT external_user_id FROM forge.biometric_user_removals WHERE branch_id=@b", null, ("b", branchId)))
            .Should().Be("77", "nobody else remembers that this person is still on the door");
        (await database.ScalarAsync<string>("SELECT action_type FROM forge.privacy_action_tombstones WHERE target_id=@m", null, ("m", id))).Should().Be("delete_member");
        (await database.ScalarAsync<string>("SELECT metadata->>'memberCode' FROM forge.audit_events WHERE action='member.deleted' AND entity_id=@m", null, ("m", id)))
            .Should().Be(code);
    }

    [Fact]
    public async Task Optional_details_are_checked_stored_replaced_and_exported()
    {
        var authUserId = Guid.NewGuid();
        var (owner, _, _) = await database.CreateSessionAsync(authUserId: authUserId);
        async Task<(HttpStatusCode Status, string? Detail, JsonElement Body)> CreateAsync(string details)
        {
            var sent = await SendAsync(
                HttpMethod.Post, "/api/v1/members", owner, $$"""{"firstName":"Dev","lastName":"Rao","phone":"{{Phone()}}","email":"d@example.com","details":{{details}}}""");
            return (sent.Status, sent.Status == HttpStatusCode.Created ? null : Detail(sent.Body), sent.Body);
        }

        (await CreateAsync("""{"dateOfBirth":"2999-01-01"}""")).Detail.Should().Be("Date of birth must be in the past.");
        (await CreateAsync("""{"dateOfBirth":"1899-12-31"}""")).Detail.Should().Be("Date of birth must be in the past.");
        (await CreateAsync("""{"dateOfBirth":"12/05/1990"}""")).Detail.Should().Be("Invalid dateOfBirth. Use YYYY-MM-DD.");
        (await CreateAsync("""{"gender":"robot"}""")).Detail.Should().Be("Invalid gender.");
        (await CreateAsync("""{"emergencyPhone":"12"}""")).Detail.Should().Be("The emergency contact's mobile number is not valid.");
        (await CreateAsync($$"""{"address":"{{new string('a', 301)}}"}""")).Detail.Should().Be("address is required and must be at most 300 characters.");
        (await CreateAsync("[]")).Detail.Should().Be("Expected a JSON object.");

        var created = await CreateAsync(
            """{"dateOfBirth":"1990-05-12","gender":"female","relativeName":" Asha Rao ","relativeRelation":"Mother","emergencyName":"Ravi","emergencyPhone":"9822200061","unknown":"x"}""");
        created.Status.Should().Be(HttpStatusCode.Created);
        var id = created.Body.GetProperty("id").GetString()!;
        var details = (await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}", owner)).Body.GetProperty("details");
        details.EnumerateObject().Select(p => p.Name).Should().Equal(
            "dateOfBirth", "gender", "address", "relativeName", "relativeRelation", "emergencyName", "emergencyRelation", "emergencyPhone", "goal");
        details.GetProperty("relativeName").GetString().Should().Be("Asha Rao");
        details.GetProperty("emergencyPhone").GetString().Should().Be("+919822200061");
        details.GetProperty("address").ValueKind.Should().Be(JsonValueKind.Null);
        (await database.ScalarAsync<string>("SELECT string_agg(k,',' ORDER BY k) FROM forge.members m, jsonb_object_keys(m.details) k WHERE m.id=@m", null, ("m", id)))
            .Should().Be("dateOfBirth,emergencyName,emergencyPhone,gender,relativeName,relativeRelation", "only given fields are stored");

        // Left out: unchanged. Given: replaces all of them.
        await SendAsync(HttpMethod.Patch, $"/api/v1/members/{id}", owner, """{"notes":"x"}""", "\"1\"");
        (await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}", owner)).Body.GetProperty("details").GetProperty("gender").GetString().Should().Be("female");
        await SendAsync(HttpMethod.Patch, $"/api/v1/members/{id}", owner, """{"details":{"goal":"Strength"}}""", "\"2\"");
        details = (await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}", owner)).Body.GetProperty("details");
        details.GetProperty("goal").GetString().Should().Be("Strength");
        details.GetProperty("gender").ValueKind.Should().Be(JsonValueKind.Null);

        var export = await SendAsync(HttpMethod.Get, $"/api/v1/members/{id}/export", owner);
        export.Body.GetProperty("member").GetProperty("details").GetProperty("goal").GetString().Should().Be("Strength");
    }

    [Fact]
    public async Task Anonymize_scrubs_the_member_and_respects_legal_holds()
    {
        var authUserId = Guid.NewGuid();
        var (owner, userId, branchId) = await database.CreateSessionAsync(authUserId: authUserId);
        _passwords.Accept("correct horse", authUserId);
        var id = (await SendAsync(HttpMethod.Post, "/api/v1/members", owner, $$"""{"firstName":"Anon","lastName":"Me","phone":"{{Phone()}}","email":"t@example.com","details":{"address":"12 MG Road"} }""")).Body.GetProperty("id").GetString()!;

        (await SendAsync(HttpMethod.Post, $"/api/v1/members/{id}/anonymize", owner, """{"reason":"request"}""")).Status.Should().Be(HttpStatusCode.Forbidden);

        await database.ExecuteAsync(
            """
            INSERT INTO forge.legal_holds (id,branch_id,member_id,reason,active,created_by,created_at)
            VALUES ('lh_' || md5(random()::text),@b,@m,'audit',true,@u,now())
            """,
            ("b", branchId), ("m", id), ("u", userId));
        var held = await SendAsync(HttpMethod.Post, $"/api/v1/members/{id}/anonymize", owner, """{"reason":"request","currentPassword":"correct horse"}""");
        Code(held.Body).Should().Be("legal-hold-active");
        await database.ExecuteAsync("UPDATE forge.legal_holds SET active=false WHERE member_id=@m", ("m", id));
        await database.ExecuteAsync(
            """
            INSERT INTO forge.invoices (id,branch_id,member_id,number,status,issue_date,due_date,total_minor,currency,version,created_by,created_at,billed_to_name)
            VALUES ('inv_' || md5(random()::text),@b,@m,'INV-ANON','open',current_date,current_date,1,'INR',1,@u,now(),'Anon Me')
            """,
            ("b", branchId), ("m", id), ("u", userId));

        var done = await SendAsync(HttpMethod.Post, $"/api/v1/members/{id}/anonymize", owner, """{"reason":"request","currentPassword":"correct horse"}""");
        done.Status.Should().Be(HttpStatusCode.OK);
        done.Body.GetProperty("status").GetString().Should().Be("anonymized");
        (await database.ScalarAsync<string>("SELECT first_name||' '||last_name||coalesce(phone,'-') FROM forge.members WHERE id=@m", null, ("m", id)))
            .Should().Be("Anonymized Member-");
        (await database.ScalarAsync<string>("SELECT details::text FROM forge.members WHERE id=@m", null, ("m", id))).Should().Be("{}");
        (await database.ScalarAsync<string>("SELECT billed_to_name FROM forge.invoices WHERE member_id=@m", null, ("m", id))).Should().Be("Anonymized Member");
        var again = await SendAsync(HttpMethod.Post, $"/api/v1/members/{id}/anonymize", owner, """{"reason":"request","currentPassword":"correct horse"}""");
        Detail(again.Body).Should().Be("Member is already anonymized.");
        (await SendAsync(HttpMethod.Patch, $"/api/v1/members/{id}", owner, """{"notes":"x"}""", "\"2\"")).Status.Should().Be(HttpStatusCode.NotFound);
    }
}
