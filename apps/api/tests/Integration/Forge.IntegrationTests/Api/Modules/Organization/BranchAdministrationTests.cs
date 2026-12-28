using System.Net;
using System.Text.Json;
using Forge.Api.Pipeline;
using Forge.IntegrationTests.Api.Contract;

namespace Forge.IntegrationTests.Api.Modules.Organization;

/// <summary>Editing, closing and reopening branches, their history and the all-branches comparison (branch-admin.ts).</summary>
[Collection(ApiCollection.Name)]
public sealed class BranchAdministrationTests(ApiDatabase database) : ApiModuleTest(database)
{
    private const string Confirmed = "\"currentPassword\":\"correct horse\"";

    /// <summary>An Owner whose password the provider accepts, with a valid country code on the seeded branch.</summary>
    private async Task<SeededSession> OwnerAsync()
    {
        var auth = Guid.NewGuid();
        var owner = await Database.SeedSessionAsync(new SessionSeed { AuthUserId = auth });
        Passwords.Accept(FakePasswordVerifier.Password, auth);
        await ValidCountryAsync(owner.BranchId);
        return owner;
    }

    private Task ValidCountryAsync(string branchId) =>
        Database.ExecuteAsync("UPDATE forge.branches SET default_country_code='+91' WHERE id=@b", ("b", branchId));

    private Task<ApiResult> PatchAsync(SeededSession session, string branchId, string json, int? version = 1) =>
        SendAsync(HttpMethod.Patch, $"/branches/{branchId}", session, json, version is null ? null : $"\"{version}\"");

    private static HashSet<string> RefusedInContract() =>
    [
        .. ContractOperations.ReadJson("openapi.json").GetProperty("paths").EnumerateObject()
            .SelectMany(path => path.Value.EnumerateObject()
                .Where(op => op.Value.TryGetProperty("x-forge-closed-branch", out var mark) && mark.GetString() == "refused")
                .Select(op => $"{op.Name.ToUpperInvariant()} {path.Name["/api/v1".Length..]}")),
    ];

    [Fact]
    public void Closed_branch_list_matches_the_contract() =>
        ClosedBranchGuard.Refused.Should().BeEquivalentTo(RefusedInContract());

    [Fact]
    public async Task Closing_needs_the_password_and_a_reason_then_stops_new_business_only()
    {
        var owner = await OwnerAsync();
        var path = owner.BranchId;

        (await PatchAsync(owner, path, """{"closed":true}""", version: null)).Status.Should().Be(HttpStatusCode.PreconditionRequired);
        (await PatchAsync(owner, path, """{"closed":true}""", version: 9)).Status.Should().Be(HttpStatusCode.PreconditionFailed);
        (await PatchAsync(owner, path, """{"closed":"yes"}""")).Detail.Should().Be("closed must be true or false.");
        (await PatchAsync(owner, path, $$"""{"closed":true,{{Confirmed}}}""")).Status.Should().Be(HttpStatusCode.UnprocessableEntity);
        (await PatchAsync(owner, path, """{"closed":true,"closeReason":"Lease ended"}""")).Code.Should().Be("step-up-required");
        (await GetAsync("/session", owner)).Body.GetProperty("branchClosed").GetBoolean().Should().BeFalse();

        var closed = await PatchAsync(owner, path, $$"""{"closed":true,"closeReason":"Lease ended",{{Confirmed}}}""");
        closed.Status.Should().Be(HttpStatusCode.OK);
        closed.Number("version").Should().Be(2);
        closed.Body.GetProperty("closedAt").GetString().Should().EndWith("Z");
        closed.Response.Headers.ETag!.Tag.Should().Be("\"2\"");
        (await GetAsync("/session", owner)).Body.GetProperty("branchClosed").GetBoolean().Should().BeTrue();

        foreach (var operation in ContractOperations.All().Where(o => ClosedBranchGuard.Refused.Contains(o.Id)))
        {
            var refused = await SendAsync(new HttpMethod(operation.Method), operation.PathWith("x"), owner);
            refused.Status.Should().Be(HttpStatusCode.Conflict, operation.Id);
            refused.Code.Should().Be("branch-closed", operation.Id);
        }

        // Someone whose role may not use the operation is told that, closed or not.
        var trainer = await ColleagueAsync(owner, "trainer");
        (await PostAsync("/sales", trainer)).Code.Should().Be("forbidden");

        // Records stay readable, and what winds the branch down still reaches its handler.
        (await GetAsync("/members", owner)).Status.Should().Be(HttpStatusCode.OK);
        (await PostAsync("/payments", owner)).Code.Should().NotBe("branch-closed");
        (await PostAsync("/memberships/x/cancel", owner)).Code.Should().NotBe("branch-closed");
        (await PostAsync("/integrations/biometrics/punches/x/resolve", owner, """{"action":"dismiss"}""")).Code.Should().Be("not-found");
        (await PostAsync("/integrations/biometrics/punches/x/resolve", owner, """{"action":"assign_and_admit"}""")).Code.Should().Be("branch-closed");

        // Closing it again changes nothing, so it needs no password and keeps the first date.
        var again = await PatchAsync(owner, path, """{"closed":true}""", version: 2);
        again.Text("closedAt").Should().Be(closed.Text("closedAt"));

        (await PatchAsync(owner, path, """{"closed":false}""", version: 3)).Code.Should().Be("step-up-required");
        var open = await PatchAsync(owner, path, $$"""{"closed":false,{{Confirmed}}}""", version: 3);
        open.Body.GetProperty("closedAt").ValueKind.Should().Be(JsonValueKind.Null);
        (await PostAsync("/leads", owner)).Code.Should().Be("validation-error");

        var history = await GetAsync($"/branches/{path}/history", owner);
        var items = history.Body.GetProperty("items").EnumerateArray().ToList();
        items.Select(i => i.GetProperty("action").GetString()).Should().Equal("branch.reopened", "branch.closed");
        items[1].GetProperty("actorName").GetString().Should().Be("Test User");
        items[1].GetProperty("metadataJson").GetString().Should().Contain("Lease ended");
    }

    [Fact]
    public async Task An_owner_edits_another_branch_and_pages_its_history()
    {
        var owner = await OwnerAsync();
        var other = await Database.SeedBranchAsync($"Other {Guid.NewGuid():N}", isDefault: false);
        await ValidCountryAsync(other);
        var name = $"Renamed {Guid.NewGuid():N}";

        var saved = await PatchAsync(owner, other, $$"""{"name":"{{name}}","address":"12 MG Road"}""");
        saved.Status.Should().Be(HttpStatusCode.OK);
        saved.Text("name").Should().Be(name);
        saved.Text("address").Should().Be("12 MG Road");
        saved.Body.GetProperty("isCurrent").GetBoolean().Should().BeFalse();
        (await PatchAsync(owner, other, """{"upiVpa":"forge@okaxis"}""", version: 2)).Code.Should().Be("step-up-required");
        (await PatchAsync(owner, other, $$"""{"upiVpa":"forge@okaxis",{{Confirmed}}}""", version: 2)).Text("upiVpa").Should().Be("forge@okaxis");

        // The change belongs to the edited branch's audit log, not to the one the Owner was in.
        (await Database.ScalarAsync<string>(
            "SELECT string_agg(DISTINCT branch_id,',') FROM forge.audit_events WHERE entity_type='branch' AND entity_id=@b", null, ("b", other)))
            .Should().Be(other);

        var first = await GetAsync($"/branches/{other}/history?limit=1", owner);
        first.Body.GetProperty("items")[0].GetProperty("metadataJson").GetString().Should().Be("""{"changedFields": ["upiVpa"]}""");
        var second = await GetAsync($"/branches/{other}/history?limit=1&cursor={Uri.EscapeDataString(first.Text("nextCursor"))}", owner);
        second.Body.GetProperty("items")[0].GetProperty("metadataJson").GetString().Should().Be("""{"changedFields": ["name", "address"]}""");
        second.Body.GetProperty("nextCursor").ValueKind.Should().Be(JsonValueKind.Null);

        (await PatchAsync(owner, "br_missing", "{}")).Status.Should().Be(HttpStatusCode.NotFound);
        (await GetAsync("/branches/br_missing/history", owner)).Status.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task The_last_open_branch_cannot_close()
    {
        var owner = await OwnerAsync();
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
            SELECT id,'closure','{"closedAt":"last-open-test","reason":"x"}',1,'seed',now() FROM forge.branches WHERE id<>@b ON CONFLICT DO NOTHING
            """,
            ("b", owner.BranchId));
        try
        {
            var refused = await PatchAsync(owner, owner.BranchId, $$"""{"name":"Not saved","closed":true,"closeReason":"x",{{Confirmed}}}""");
            refused.Status.Should().Be(HttpStatusCode.Conflict);
            refused.Code.Should().Be("last-open-branch");
            (await GetAsync("/session", owner)).Text("branchName").Should().NotBe("Not saved");
        }
        finally
        {
            await Database.ExecuteAsync("DELETE FROM forge.settings WHERE key='closure' AND value->>'closedAt'='last-open-test'");
        }
    }

    [Fact]
    public async Task Overview_puts_every_branch_side_by_side_with_its_own_days_and_figures()
    {
        var owner = await OwnerAsync();
        var other = await Database.SeedBranchAsync($"Quiet {Guid.NewGuid():N}", isDefault: false, timeZone: "Pacific/Auckland");
        var b = owner.BranchId;
        var member = await SeedMemberAsync(b);
        var (_, version) = await SeedPlanAsync(b);
        var expiring = await SeedMembershipAsync(b, member, version, -20, 5);
        await SeedMembershipAsync(b, await SeedMemberAsync(b), version, -5, 60);
        var renewed = await SeedMembershipAsync(b, await SeedMemberAsync(b), version, -20, 3);
        var renewal = await SeedMembershipAsync(b, await SeedMemberAsync(b), version, 4, 34);
        await Database.ExecuteAsync(
            """
            UPDATE forge.memberships SET previous_membership_id=@renewed WHERE id=@renewal;
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at)
              VALUES (@p,@b,@m,5000,'INR','cash',now(),'seed',now()), (@old,@b,@m,900,'INR','cash',now()-interval '90 days','seed',now());
            INSERT INTO forge.refunds (id,branch_id,payment_id,amount_minor,reason,approved_by,created_by,created_at) VALUES (@r,@b,@p,1500,'x','seed','seed',now());
            INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at)
              VALUES (@e,@b,'Rent',2200,'INR',@today::date,'Seed','seed',now()), (@e2,@b,'Rent',70,'INR',@old_day::date,'Seed','seed',now());
            INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
              VALUES (@a,@b,@m,now(),@today::date,'manual','seed',now()), (@a2,@b,@m,now(),@old_day::date,'manual','seed',now());
            INSERT INTO forge.classes (id,branch_id,name,starts_at,ends_at,capacity,status,version,created_by,created_at)
              VALUES (@c,@b,'Yoga',now()-interval '3 days',now()-interval '71 hours',10,'scheduled',1,'seed',now()),
                     (@c2,@b,'Cancelled',now()-interval '3 days',now()-interval '71 hours',50,'cancelled',1,'seed',now());
            INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at) VALUES (@k,@b,@c,@m,'booked',false,'seed',now());
            INSERT INTO forge.reconciliation_incidents (id,branch_id,detected_at,category,entity_type,entity_id,details,status)
              VALUES (@i,@b,now(),'payment_mismatch','payment',@p,'{}','open');
            """,
            ("renewed", renewed), ("renewal", renewal), ("p", NewId("pay")), ("old", NewId("pay")), ("b", b), ("m", member), ("r", NewId("rfd")),
            ("a", NewId("att")), ("a2", NewId("att")), ("today", Today), ("old_day", Day(-60)), ("c", NewId("cls")), ("c2", NewId("cls")),
            ("k", NewId("bkg")), ("i", NewId("inc")), ("e", NewId("exp")), ("e2", NewId("exp")));

        var overview = await GetAsync("/branches/overview?period=last-30-days", owner);
        overview.Status.Should().Be(HttpStatusCode.OK);
        var rows = overview.Body.GetProperty("items").EnumerateArray().ToDictionary(r => r.GetProperty("branchId").GetString()!);
        var row = rows[b];
        string.Join(',', row.EnumerateObject().Where(p => p.Value.ValueKind == JsonValueKind.Number).Select(p => $"{p.Name}={p.Value.GetRawText()}"))
            .Should().Be(
                "activeMembers=3,checkIns=1,paymentsMinor=5000,refundsMinor=1500,expensesMinor=2200,newMembers=4,renewals=1,expiringSoon=1,classBooked=1,classCapacity=10,openIncidents=1",
                $"{expiring} ends in 5 days and is the only one not renewed");
        row.GetProperty("isCurrent").GetBoolean().Should().BeTrue();
        row.GetProperty("fromDay").GetString().Should().Be(Day(-29));
        row.GetProperty("toDay").GetString().Should().Be(Today);
        rows[other].GetProperty("checkIns").GetInt32().Should().Be(0);
        rows[other].GetProperty("classCapacity").GetInt32().Should().Be(0);
        overview.Text("source").Should().Be("live");
        overview.Text("asOf").Should().Be(overview.Text("generatedAt"));

        var month = (await GetAsync("/branches/overview", owner)).Body;
        month.GetProperty("period").GetString().Should().Be("this-month");
        month.GetProperty("items").EnumerateArray().Single(r => r.GetProperty("branchId").GetString() == b)
            .GetProperty("fromDay").GetString().Should().Be(Today[..8] + "01");
        var last = (await GetAsync("/branches/overview?period=last-month", owner)).Body.GetProperty("items").EnumerateArray()
            .Single(r => r.GetProperty("branchId").GetString() == b);
        last.GetProperty("fromDay").GetString().Should().EndWith("-01");
        string.CompareOrdinal(last.GetProperty("toDay").GetString(), Today[..8] + "01").Should().BeNegative();

        (await GetAsync("/branches/overview?period=decade", owner)).Detail.Should().Be("Invalid period.");
        (await GetAsync("/branches/overview?branch=x", owner)).Status.Should().Be(HttpStatusCode.BadRequest);
        var manager = await ColleagueAsync(owner, "manager");
        (await GetAsync("/branches/overview", manager)).Status.Should().Be(HttpStatusCode.Forbidden);
    }

    [Fact]
    public async Task Overview_totals_each_currency_and_reads_the_rollups_only_while_every_branch_has_fresh_ones()
    {
        var owner = await OwnerAsync();
        var dubai = await Database.SeedBranchAsync($"Dubai {Guid.NewGuid():N}", isDefault: false);
        await Database.ExecuteAsync("UPDATE forge.branches SET currency='AED' WHERE id=@b", ("b", dubai));
        await Database.ExecuteAsync(
            """
            -- Other tests share this database and leave their own rollups.
            DELETE FROM forge.analytics_rollup_state;
            DELETE FROM forge.analytics_daily;
            INSERT INTO forge.analytics_daily (branch_id,day,gross_payments_minor,refunds_minor,expenses_minor,check_ins,new_members,renewals,class_capacity,class_booked,computed_at)
              SELECT id,@today::date,1000,100,300,7,2,1,20,10,now() FROM forge.branches
              UNION ALL SELECT id,@old::date,9999,0,0,0,0,0,0,0,now() FROM forge.branches;
            INSERT INTO forge.analytics_rollup_state (branch_id,watermark,last_run_at,last_run_ms,last_days_recomputed)
              SELECT id,'2026-01-02T03:04:05Z',now()-interval '85 minutes',1,1 FROM forge.branches;
            """,
            ("today", Today), ("old", Day(-60)));
        try
        {
            var body = (await GetAsync("/branches/overview?period=last-30-days", owner)).Body;
            body.GetProperty("source").GetString().Should().Be("rollup");
            body.GetProperty("asOf").GetString().Should().Be("2026-01-02T03:04:05.000Z");
            var items = body.GetProperty("items").EnumerateArray().ToList();
            var totals = body.GetProperty("totals").EnumerateArray().ToDictionary(t => t.GetProperty("currency").GetString()!);
            totals.Keys.Should().BeEquivalentTo(items.Select(i => i.GetProperty("currency").GetString()).Distinct());
            foreach (var (currency, total) in totals)
            {
                var same = items.Count(i => i.GetProperty("currency").GetString() == currency);
                total.GetProperty("branches").GetInt32().Should().Be(same);
                total.GetProperty("paymentsMinor").GetDouble().Should().Be(1000 * same);
                total.GetProperty("refundsMinor").GetDouble().Should().Be(100 * same);
                total.GetProperty("expensesMinor").GetDouble().Should().Be(300 * same);
                total.GetProperty("checkIns").GetInt32().Should().Be(7 * same);
                total.GetProperty("classBooked").GetInt32().Should().Be(10 * same);
            }

            await Database.ExecuteAsync("UPDATE forge.analytics_rollup_state SET last_run_at=now()-interval '91 minutes' WHERE branch_id=@b", ("b", owner.BranchId));
            (await GetAsync("/branches/overview", owner)).Text("source").Should().Be("live", "one branch's figures are too old");
            await Database.ExecuteAsync("DELETE FROM forge.analytics_rollup_state WHERE branch_id=@b", ("b", owner.BranchId));
            (await GetAsync("/branches/overview", owner)).Text("source").Should().Be("live", "one branch has none");
        }
        finally
        {
            await Database.ExecuteAsync("DELETE FROM forge.analytics_rollup_state; DELETE FROM forge.analytics_daily;");
        }
    }

    [Fact]
    public async Task A_session_without_a_chosen_branch_starts_in_an_open_one()
    {
        var open = await Database.SeedBranchAsync($"Open {Guid.NewGuid():N}", isDefault: false);
        var owner = await Database.SeedSessionAsync(new SessionSeed { ExtraBranches = [open] });
        (await GetAsync("/session", owner)).Text("branchId").Should().Be(owner.BranchId);
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES (@b,'closure','{"closedAt":"2026-01-01T00:00:00.000Z"}',1,'seed',now())
            """,
            ("b", owner.BranchId));
        (await GetAsync("/session", owner)).Text("branchId").Should().Be(open);
    }
}
