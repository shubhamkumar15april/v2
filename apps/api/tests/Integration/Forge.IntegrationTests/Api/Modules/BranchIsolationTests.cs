using System.Net;
using System.Text.Json;
using Forge.Infrastructure.Crypto;
using Forge.IntegrationTests.Api.Contract;

namespace Forge.IntegrationTests.Api.Modules;

/// <summary>
/// Cross-branch access (OWASP API1, broken object level authorization) for every operation with a record id in its path:
/// another branch's record answers exactly like one that does not exist. The operations, records and bodies come from
/// <c>packages/api-contract/branch-isolation.json</c>, which the BFF's test runs too.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class BranchIsolationTests(ApiDatabase database) : ApiModuleTest(database)
{
    private static readonly JsonElement Plan = ContractOperations.ReadJson("branch-isolation.json");

    private static string OpOf(JsonElement testCase) => testCase.GetProperty("op").GetString()!;

    private static bool Is(JsonElement testCase, string flag) => testCase.TryGetProperty(flag, out var value) && value.GetBoolean();

    [Fact]
    public void Every_operation_with_a_path_parameter_is_listed()
    {
        var listed = Plan.GetProperty("cases").EnumerateArray().Select(OpOf)
            .Concat(Plan.GetProperty("exempt").EnumerateObject().Select(e => e.Name)).ToList();
        listed.Should().OnlyHaveUniqueItems();
        listed.Should().BeEquivalentTo(ContractOperations.All().Where(o => o.Path.Contains('{', StringComparison.Ordinal)).Select(o => o.Id));
    }

    [Fact]
    public async Task Another_branchs_record_looks_like_a_missing_one()
    {
        var home = await Database.SeedSessionAsync(new SessionSeed { AuthUserId = Guid.NewGuid() });
        var homeRecords = await SeedRecordsAsync(home);
        var other = await Database.SeedSessionAsync(new SessionSeed { AuthUserId = Guid.NewGuid() });
        var otherRecords = await SeedRecordsAsync(other);

        var wrong = new List<string>();
        foreach (var testCase in Plan.GetProperty("cases").EnumerateArray())
        {
            // Fresh sessions and limits for each operation: this test is about the records, not the limits.
            await Database.ExecuteAsync("DELETE FROM forge.auth_throttles");
            var ids = testCase.GetProperty("ids").EnumerateArray().Select(i => i.GetString()!).ToList();
            var role = testCase.TryGetProperty("as", out var asRole) ? asRole.GetString()! : "owner";
            var foreign = await CallAsync(testCase, await CallerAsync(role, other.BranchId, otherRecords), [.. ids.Select(i => homeRecords[i])], otherRecords);
            var missing = await CallAsync(testCase, await CallerAsync(role, other.BranchId, otherRecords), [.. ids.Select(_ => "x_missing")], otherRecords);
            if (foreign.Status != HttpStatusCode.NotFound || missing.Status != HttpStatusCode.NotFound || foreign.Detail != missing.Detail)
            {
                wrong.Add($"{OpOf(testCase)}: another branch {Describe(foreign)}, missing {Describe(missing)}");
            }

            // The control: in its own branch the same request finds the record, so the 404 above was about the branch.
            var own = await CallAsync(testCase, await CallerAsync(role, home.BranchId, homeRecords), [.. ids.Select(i => homeRecords[i])], homeRecords);
            if (own.Status is HttpStatusCode.NotFound or HttpStatusCode.UnprocessableEntity or HttpStatusCode.Forbidden or HttpStatusCode.BadRequest)
            {
                wrong.Add($"{OpOf(testCase)}: own branch {Describe(own)}");
            }
        }

        string.Join("\n", wrong).Should().BeEmpty();
    }

    /// <summary>
    /// The same for a record id in the body or the query: another branch's record is answered like a missing one, and
    /// a record of the branch itself is not. Each reference gets its own branch, so no request sees what an earlier one did.
    /// </summary>
    [Fact]
    public async Task Another_branchs_id_in_a_body_or_filter_looks_like_a_missing_one()
    {
        var other = await Database.SeedSessionAsync(new SessionSeed { AuthUserId = Guid.NewGuid() });
        var otherRecords = await SeedRecordsAsync(other);

        var wrong = new List<string>();
        foreach (var reference in Plan.GetProperty("references").EnumerateArray())
        {
            await Database.ExecuteAsync("DELETE FROM forge.auth_throttles");
            var home = await Database.SeedSessionAsync(new SessionSeed { AuthUserId = Guid.NewGuid() });
            var homeRecords = await SeedRecordsAsync(home);
            // Attendance can only be marked in a class that has started.
            await Database.ExecuteAsync("UPDATE forge.classes SET starts_at=now()-interval '1 hour' WHERE id=@c", ("c", homeRecords["class"]));
            string[] sent = [.. homeRecords.Values, .. otherRecords.Values, "x_missing"];
            var missing = await ReferAsync(homeRecords.ToDictionary(r => r.Key, _ => "x_missing", StringComparer.Ordinal));
            var foreign = await ReferAsync(otherRecords);
            if (Comparable(missing, sent) != Comparable(foreign, sent))
            {
                wrong.Add($"{reference}: another branch {Describe(foreign)}, missing {Describe(missing)}");
            }

            // The control: the branch's own record is found, so the answer above was about the branch.
            var own = await ReferAsync(homeRecords);
            if (!reference.TryGetProperty("sameWhenOwn", out _) && Comparable(own, sent) == Comparable(missing, sent))
            {
                wrong.Add($"{reference}: own branch {Describe(own)}, like a missing one");
            }

            async Task<ApiResult> ReferAsync(Dictionary<string, string> tested)
            {
                var ids = reference.TryGetProperty("ids", out var list) ? list.EnumerateArray().Select(i => homeRecords[i.GetString()!]).ToList() : [];
                return await CallAsync(reference, await CallerAsync("owner", home.BranchId, homeRecords), ids, homeRecords, tested);
            }
        }

        string.Join("\n", wrong).Should().BeEmpty();
    }

    /// <summary>The status, and the problem's text or the body with the ids that were sent taken out.</summary>
    private static string Comparable(ApiResult result, string[] sent) =>
        (int)result.Status < 400
            ? $"{(int)result.Status} {sent.Aggregate(result.Body.ToString(), (text, id) => text.Replace(id, "id", StringComparison.Ordinal))}"
            : Describe(result);

    private static string Describe(ApiResult result) =>
        (int)result.Status < 400 ? $"{(int)result.Status}" : $"{(int)result.Status} \"{result.Detail}\"";

    /// <summary>A new account in the branch; its <see cref="SeededSession.UserId"/> also names its password.</summary>
    private async Task<SeededSession> CallerAsync(string role, string branchId, Dictionary<string, string> records)
    {
        var authUserId = Guid.NewGuid();
        Passwords.Accept($"password of {authUserId}", authUserId);
        var session = await Database.SeedSessionAsync(new SessionSeed { Role = role, AuthUserId = authUserId, ExtraBranches = [branchId], ActiveBranch = branchId });
        if (role is "trainer" or "member")
        {
            // Only one account may be linked to the profile, so it moves to the newest one.
            await Database.ExecuteAsync(
                $"UPDATE forge.users SET {role}_id=NULL WHERE {role}_id=@p; UPDATE forge.users SET {role}_id=@p WHERE id=@u", ("p", records[role]), ("u", session.UserId));
        }

        return session with { UserId = authUserId.ToString() };
    }

    private Task<ApiResult> CallAsync(JsonElement testCase, SeededSession session, IReadOnlyList<string> ids, IReadOnlyDictionary<string, string> own, IReadOnlyDictionary<string, string>? tested = null)
    {
        var parts = OpOf(testCase).Split(' ');
        var next = 0;
        var path = ContractOperations.Parameters().Replace(parts[1], _ => ids[next++]);
        var body = testCase.TryGetProperty("body", out var json) ? json.GetRawText() : "{}";
        body = own.Aggregate(body, (text, record) => text.Replace("{{" + record.Key + "}}", record.Value, StringComparison.Ordinal));
        if (tested is not null)
        {
            string Fill(string text) => tested.Aggregate(text, (t, record) => t.Replace("[[" + record.Key + "]]", record.Value, StringComparison.Ordinal));
            (path, body) = (Fill(path), Fill(body));
        }

        if (Is(testCase, "stepUp"))
        {
            body = $$"""{"currentPassword":"password of {{session.UserId}}"{{(body == "{}" ? string.Empty : ",")}}{{body.TrimStart()[1..]}}""";
        }

        return SendAsync(
            new HttpMethod(parts[0]), path, session, body,
            ifMatch: Is(testCase, "ifMatch") ? "\"1\"" : null, key: Is(testCase, "idempotent") ? NewId("key") : null);
    }

    /// <summary>One record of every kind the list names, in the session's branch.</summary>
    private async Task<Dictionary<string, string>> SeedRecordsAsync(SeededSession owner)
    {
        var branch = owner.BranchId;
        var member = await SeedMemberAsync(branch, email: "asha@example.com");
        var (plan, planVersion) = await SeedPlanAsync(branch);
        var (_, dearerPlanVersion) = await SeedPlanAsync(branch, "Quarterly", days: 90, price: 400000);
        var staffSession = await Database.SeedSessionAsync(
            new SessionSeed { Role = "reception", AuthUserId = Guid.NewGuid(), ExtraBranches = [branch], ActiveBranch = branch });
        await Database.ExecuteAsync(
            "DELETE FROM forge.user_branches WHERE user_id=@u AND branch_id<>@b", ("u", staffSession.UserId), ("b", branch));
        var ids = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["member"] = member,
            ["plan"] = plan,
            ["planVersion"] = planVersion,
            ["dearerPlanVersion"] = dearerPlanVersion,
            ["membership"] = await SeedMembershipAsync(branch, member, planVersion, -10, 20),
            ["invoice"] = await SeedInvoiceAsync(branch, member, Today, 5000),
            ["user"] = staffSession.UserId,
            ["userSession"] = staffSession.SessionId,
            // The branch the staff account was created with: open, and neither the home nor the other one.
            ["openBranch"] = staffSession.BranchId,
        };
        foreach (var name in new[]
                 {
                     "class", "lead", "video", "payment", "trainer", "incident", "asset", "maintenance", "complaint", "item", "checkIn", "consent", "workoutPlan",
                     "workoutVersion", "followUp", "device", "mapping", "punch", "importPreview", "booking", "expense", "shift",
                     "apiKey", "refundRequest",
                 })
        {
            ids[name] = NewId(name.ToLowerInvariant());
        }

        await Database.ExecuteAsync(
            """
            INSERT INTO forge.api_keys (id,branch_id,name,key_hint,secret_hash,requests_per_minute,requests_per_day,expires_at,created_by,created_at,updated_at)
              VALUES (@apiKey,@b,'Website','frg_key_abcd',md5(@apiKey)||md5(@b),60,1000,now()+interval '30 days',@u,now(),now());
            INSERT INTO forge.trainers (id,branch_id,name,specialty,status,version,created_at) VALUES (@trainer,@b,'Tara','Yoga','active',1,now());
            INSERT INTO forge.trainer_assignments (id,branch_id,member_id,trainer_id,assigned_from,assigned_by,created_at)
              VALUES (@trainer,@b,@member,@trainer,'2020-01-01',@u,now());
            INSERT INTO forge.classes (id,branch_id,name,trainer_id,starts_at,ends_at,capacity,status,version,created_by,created_at)
              VALUES (@class,@b,'Yoga',@trainer,now()+interval '1 day',now()+interval '25 hours',10,'scheduled',1,@u,now());
            INSERT INTO forge.bookings (id,branch_id,class_id,member_id,status,late_cancel,created_by,created_at) VALUES (@booking,@b,@class,@member,'booked',false,@u,now());
            INSERT INTO forge.leads (id,branch_id,first_name,last_name,phone,email,source,stage,owner_user_id,version,created_at)
              VALUES (@lead,@b,'Riya','Shah','+919800000055','riya@example.com','walk_in','new',@user,1,now());
            UPDATE forge.leads l SET phone=m.phone FROM forge.members m WHERE l.id=@lead AND m.id=@member;
            INSERT INTO forge.media_videos (id,branch_id,bunny_video_id,title,kind,status,created_by,created_at,updated_at) VALUES (@video,@b,@video,'Squat','exercise','ready',@u,now(),now());
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at) VALUES (@payment,@b,@member,5000,'INR','cash',now(),@u,now());
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,recorded_by,created_at) VALUES (@refundRequest,@b,@member,5000,'INR','cash',now(),@u,now());
            INSERT INTO forge.payment_refund_requests (id,branch_id,payment_id,provider,amount_minor,currency,reason,deallocations,status,through_provider,created_by,created_at,updated_at)
              VALUES (@refundRequest,@b,@refundRequest,'manual',100,'INR','Left','[]','awaiting_approval',false,@user,now(),now());
            INSERT INTO forge.reconciliation_incidents (id,branch_id,detected_at,category,entity_type,entity_id,details,status)
              VALUES (@incident,@b,now(),'payment_mismatch','payment',@payment,'{}','open');
            INSERT INTO forge.assets (id,branch_id,asset_tag,name,location,status,version,created_at) VALUES (@asset,@b,@asset,'Bike','Hall','in_service',1,now());
            INSERT INTO forge.maintenance_tasks (id,branch_id,asset_id,description,due_on,status,version,created_by,created_at) VALUES (@maintenance,@b,@asset,'Oil','2030-01-01','open',1,@u,now());
            INSERT INTO forge.complaints (id,branch_id,category,priority,subject,details,created_by,created_at,updated_at) VALUES (@complaint,@b,'other','low','Noise','Loud',@u,now(),now());
            INSERT INTO forge.inventory_items (id,branch_id,name,category,unit,reorder_threshold,supplier,unit_cost_minor,currency,version,created_at)
              VALUES (@item,@b,'Water','drinks','bottle',0,'Acme',100,'INR',1,now());
            INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at) VALUES (@checkIn,@b,@member,now(),@today::date,'desk',@u,now());
            INSERT INTO forge.consents (id,branch_id,member_id,purpose,granted_at,evidence_note,recorded_by,created_at) VALUES (@consent,@b,@member,'health_data',now(),'Form',@u,now());
            INSERT INTO forge.workout_plans (id,branch_id,member_id,trainer_id,title,created_at) VALUES (@workoutPlan,@b,@member,@trainer,'Strength',now());
            INSERT INTO forge.workout_plan_versions (id,plan_id,version_no,content,created_by,created_at) VALUES (@workoutVersion,@workoutPlan,1,'{"days":[]}',@u,now());
            INSERT INTO forge.renewal_follow_ups (id,branch_id,membership_id,status,outcome,note,created_by,created_at) VALUES (@followUp,@b,@membership,'open','contacted','Will call',@u,now());
            INSERT INTO forge.biometric_devices (id,branch_id,serial_number,device_name,last_synced_at,created_at) VALUES (@device,@b,@device,'Door',now(),now());
            INSERT INTO forge.biometric_member_mappings (id,branch_id,member_id,device_serial,external_user_id,created_at,updated_at) VALUES (@mapping,@b,@member,@device,'41',now(),now());
            INSERT INTO forge.biometric_punch_events (id,branch_id,device_serial,external_user_id,punch_time_raw,punch_at,ingest_status,created_at) VALUES (@punch,@b,@device,'99','raw',now(),'unmapped',now());
            INSERT INTO forge.import_previews (id,branch_id,created_by,file_hash,total_rows,valid_row_count,parsed_rows,errors,created_at,expires_at)
              VALUES (@importPreview,@b,@u,@hash,0,0,'[]','[]',now(),now()+interval '1 hour');
            INSERT INTO forge.expenses (id,branch_id,category,amount_minor,currency,expense_date,supplier,created_by,created_at) VALUES (@expense,@b,'rent',1000,'INR','2030-01-01','Acme',@u,now());
            INSERT INTO forge.staff_shifts (id,branch_id,user_id,starts_at,ends_at,created_by,created_at) VALUES (@shift,@b,@user,now()+interval '2 days',now()+interval '50 hours',@u,now());
            """,
            [.. ids.Select(i => (i.Key, (object?)i.Value)), ("b", branch), ("u", owner.UserId), ("today", Today), ("hash", AppSecret.Hash(branch))]);
        return ids;
    }
}
