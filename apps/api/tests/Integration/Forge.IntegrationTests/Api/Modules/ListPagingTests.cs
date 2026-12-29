using System.Net;
using System.Text.Json;
using Forge.IntegrationTests.Api.Hosting;
using NodaTime;

namespace Forge.IntegrationTests.Api.Modules;

/// <summary>
/// The lists that used to stop at a fixed number (list-paging.test.ts): read page by page, each gives every row once, in the
/// order of the whole list. The rows share milliseconds but not microseconds, and their ids run against the microseconds.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class ListPagingTests(ApiDatabase database) : ApiModuleTest(database)
{
    private const int Count = 11;

    private const string Rows = """
        (SELECT n, @b||'_'||lpad(((n*7)%12)::text,2,'0') AS id,
          date_trunc('hour',now()) - interval '10 days' + make_interval(secs => (n/4)*0.001 + (n%4)*0.0001) AS at
        FROM generate_series(1,11) n) r
        """;

    private const string SeedSql = $"""
        SET session_replication_role=replica;
        INSERT INTO forge.trainers (id,branch_id,name,specialty,status,version,created_at)
          SELECT id,@b,'Coach '||(n%3),'','active',1,at FROM {Rows};
        INSERT INTO forge.plans (id,branch_id,name,description,active,version,created_at)
          SELECT id,@b,'Plan '||(n%3),'',true,1,at FROM {Rows};
        INSERT INTO forge.announcements (id,branch_id,title,body,audience,publish_at,version,created_by,created_at)
          SELECT id,@b,'Title','Body','members',at,1,'test',at FROM {Rows};
        INSERT INTO forge.assets (id,branch_id,asset_tag,name,location,status,version,created_at)
          SELECT id,@b,'TAG-'||(n*7%12),'Asset','Floor','in_service',1,at FROM {Rows};
        INSERT INTO forge.complaints (id,branch_id,category,priority,subject,details,status,resolution,created_by,created_at,updated_at)
          SELECT id,@b,'other','low','Subject','Details',(ARRAY['open','in_progress','resolved','closed'])[n%4+1],'Done','test',at,at FROM {Rows};
        INSERT INTO forge.users (id,email,display_name,role,status,must_change_password,failed_login_count,security_stamp,mfa_enabled,version,created_at)
          SELECT 'u_'||id,id||'@staff.test','Staff','trainer','active',false,0,'',false,1,at FROM {Rows};
        INSERT INTO forge.organization_memberships (organization_id,user_id) SELECT 'org_main','u_'||id FROM {Rows};
        INSERT INTO forge.staff_shifts (id,branch_id,user_id,starts_at,ends_at,created_by,created_at)
          SELECT id,@b,'u_'||id,at+interval '10 days',at+interval '10 days 1 hour','test',at FROM {Rows};
        INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,status,version,created_at,allow_duplicate_phone)
          SELECT kind||id,@b,kind||n,'Test',kind,'active',1,at,false FROM {Rows}, unnest(ARRAY['away','past']) kind;
        INSERT INTO forge.memberships (id,branch_id,member_id,plan_version_id,start_date,end_date,status,price_minor,currency,created_by,created_at)
          SELECT kind||id,@b,kind||id,'none',end_date-30,end_date,status,1,'INR','test',at
          FROM {Rows}, (VALUES ('away',current_date+30,'active'),('past',current_date-2000,'expired')) m(kind,end_date,status);
        INSERT INTO forge.attendance (id,branch_id,member_id,checked_in_at,gym_day,source,recorded_by,created_at)
          SELECT id,@b,'away'||id,at-interval '30 days',(at-interval '30 days')::date,'manual','test',at FROM {Rows} WHERE n>3;
        INSERT INTO forge.assessments (id,branch_id,member_id,assessed_on,assessor_user_id,measures,consent_id,created_at)
          SELECT id,@b,'past'||id,current_date-2000,'test',jsonb_build_object(),'none',at FROM {Rows};
        INSERT INTO forge.deletion_requests (id,branch_id,member_id,requested_by_user_id,reason,status,created_at)
          SELECT id,@b,'past'||id,'test','Moved away','pending',at FROM {Rows};
        INSERT INTO forge.reconciliation_incidents (id,branch_id,detected_at,category,entity_type,entity_id,details,status)
          SELECT id,@b,at,'test','payment',id,jsonb_build_object(),'open' FROM {Rows};
        INSERT INTO forge.reminder_jobs (id,branch_id,member_id,channel,template_key,recipient,status,created_by,created_at)
          SELECT id,@b,'away'||id,'sms','renewal','-','sent','test',at FROM {Rows};
        INSERT INTO forge.payment_webhook_events
            (id,branch_id,provider,external_event_id,event_type,signature_verified,reconciliation_status,received_at)
          SELECT id,@b,'razorpay',id,'payment.captured',true,'recorded',at FROM {Rows};
        INSERT INTO forge.biometric_punch_events
            (id,branch_id,device_serial,external_user_id,punch_time_raw,punch_at,ingest_status,created_at)
          SELECT id,@b,'SN1',id,id,date_trunc('hour',at)+make_interval(secs => n%2),'unmapped',at FROM {Rows};
        SET session_replication_role=origin;
        """;

    [Fact]
    public async Task Every_list_pages_without_gaps_or_repeats()
    {
        var owner = await Database.SeedSessionAsync();
        await Database.ExecuteAsync(SeedSql, ("b", owner.BranchId));
        var period = $"from={At(Duration.FromDays(-1))}&to={At(Duration.FromDays(1))}";

        await PagesAsync("/trainers?", owner);
        await PagesAsync("/plans?", owner);
        await PagesAsync("/announcements?", owner);
        await PagesAsync("/assets?", owner);
        await PagesAsync("/complaints?", owner);
        await PagesAsync("/complaints?status=open&", owner, count: 2);
        await PagesAsync($"/shifts?{period}&", owner);
        await PagesAsync("/members/inactive?days=14&", owner);
        await PagesAsync("/members/deletion-requests?", owner);
        await PagesAsync("/retention/due?", owner);
        await PagesAsync("/admin/reconciliation-incidents?", owner);
        await PagesAsync("/integrations/biometrics/punches?status=needs_review&", owner);
        await PagesAsync("/integrations/providers?", owner, Count, "reminders", "remindersCursor", "nextRemindersCursor");
        await PagesAsync("/integrations/providers?", owner, Count, "paymentEvents", "eventsCursor", "nextEventsCursor");

        var cursor = (await GetAsync("/complaints?limit=2", owner)).Text("nextCursor");
        (await GetAsync($"/complaints?status=open&cursor={cursor}", owner)).Status.Should().Be(HttpStatusCode.BadRequest);
        (await GetAsync($"/trainers?cursor={cursor}", owner)).Status.Should().Be(HttpStatusCode.BadRequest);
    }

    private async Task PagesAsync(
        string path, SeededSession session, int count = Count, string list = "items", string cursorName = "cursor", string next = "nextCursor")
    {
        var whole = await GetAsync($"{path}limit=100", session);
        whole.Status.Should().Be(HttpStatusCode.OK, path);
        var ids = Ids(whole.Body.GetProperty(list));
        ids.Should().HaveCount(count, path);
        whole.Body.GetProperty(next).ValueKind.Should().Be(JsonValueKind.Null, path);

        var paged = new List<string>();
        string? cursor = null;
        do
        {
            var page = await GetAsync($"{path}limit=2" + (cursor is null ? string.Empty : $"&{cursorName}={cursor}"), session);
            page.Status.Should().Be(HttpStatusCode.OK, path);
            paged.AddRange(Ids(page.Body.GetProperty(list)));
            cursor = page.Body.GetProperty(next).GetString();
        }
        while (cursor is not null && paged.Count <= Count);

        paged.Should().Equal(ids, path);
    }

    private static List<string> Ids(JsonElement items) =>
        [.. items.EnumerateArray().Select(item => (item.TryGetProperty("id", out var id) ? id : item.GetProperty("memberId")).GetString()!)];
}
