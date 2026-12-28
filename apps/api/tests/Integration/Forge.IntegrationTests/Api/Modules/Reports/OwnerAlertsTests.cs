using System.Text.Json;

namespace Forge.IntegrationTests.Api.Modules.Reports;

/// <summary>alerts.ts served by Forge.Modules.Reports.</summary>
[Collection(ApiCollection.Name)]
public sealed class OwnerAlertsTests(ApiDatabase database) : ApiModuleTest(database)
{
    private Task PolicyAsync(string branchId, string json) => Database.ExecuteAsync(
        "INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at) VALUES (@b,'policies',@v::jsonb,1,'seed',now())", ("b", branchId), ("v", json));

    private Task SeedEventAsync(string branchId, string id, string type, string status, int daysAgo) => Database.ExecuteAsync(
        """
        INSERT INTO forge.payment_webhook_events (id,branch_id,provider,external_event_id,event_type,signature_verified,amount_minor,currency,reconciliation_status,received_at)
        VALUES (@i,@b,'razorpay',@i,@t,true,5000,'INR',@s,now() - make_interval(days=>@d))
        """,
        ("i", id), ("b", branchId), ("t", type), ("s", status), ("d", daysAgo));

    [Fact]
    public async Task Alerts_count_everything_and_list_the_first_five()
    {
        var owner = await Database.SeedSessionAsync();
        var (_, version) = await SeedPlanAsync(owner.BranchId);
        for (var i = 1; i <= 6; i++)
        {
            await SeedMembershipAsync(owner.BranchId, await SeedMemberAsync(owner.BranchId, $"Soon{i}"), version, -20, i);
        }

        await SeedMembershipAsync(owner.BranchId, await SeedMemberAsync(owner.BranchId, "Later"), version, -5, 40);
        var debtor = await SeedMemberAsync(owner.BranchId, "Debtor");
        var overdue = await SeedInvoiceAsync(owner.BranchId, debtor, Day(-4), 9000);
        await SeedInvoiceAsync(owner.BranchId, debtor, Day(2), 9000);
        await SeedEventAsync(owner.BranchId, NewId("evt"), "payment.failed", "ignored", 1);
        await SeedEventAsync(owner.BranchId, NewId("evt"), "payment.captured", "unmatched", 2);
        await SeedEventAsync(owner.BranchId, NewId("evt"), "payment.captured", "matched", 1);
        await SeedEventAsync(owner.BranchId, NewId("evt"), "payment.failed", "ignored", 8);

        var alerts = (await GetAsync("/alerts", owner)).Body;
        alerts.GetProperty("gymDay").GetString().Should().Be(Today);
        alerts.GetProperty("currency").GetString().Should().Be("INR");
        var expiring = alerts.GetProperty("expiringPlans");
        expiring.GetProperty("count").GetInt32().Should().Be(6);
        expiring.GetProperty("windowDays").GetInt32().Should().Be(14);
        expiring.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("endDate").GetString()).Should().Equal(Day(1), Day(2), Day(3), Day(4), Day(5));
        expiring.GetProperty("items")[0].GetProperty("memberName").GetString().Should().Be("Soon1 Rao");
        var dues = alerts.GetProperty("overdueDues");
        dues.GetProperty("count").GetInt32().Should().Be(1);
        dues.GetProperty("outstandingMinor").GetInt64().Should().Be(9000);
        dues.GetProperty("items")[0].GetProperty("invoiceId").GetString().Should().Be(overdue);
        alerts.GetProperty("inactiveMembers").GetProperty("noPlan").GetInt32().Should().Be(1);
        var failed = alerts.GetProperty("failedPayments");
        failed.GetProperty("count").GetInt32().Should().Be(2);
        failed.GetProperty("days").GetInt32().Should().Be(7);
        failed.GetProperty("items")[0].GetProperty("eventType").GetString().Should().Be("payment.failed");
        failed.GetProperty("items")[0].GetProperty("amountMinor").GetInt64().Should().Be(5000);

        var empty = (await GetAsync("/alerts", await Database.SeedSessionAsync())).Body;
        empty.GetProperty("expiringPlans").GetProperty("count").GetInt32().Should().Be(0);
        empty.GetProperty("failedPayments").GetProperty("items").GetArrayLength().Should().Be(0);
    }

    [Fact]
    public async Task Daily_jobs_are_ok_failing_or_late()
    {
        var owner = await Database.SeedSessionAsync();
        async Task<string> StatesAsync()
        {
            var jobs = (await GetAsync("/alerts", owner)).Body.GetProperty("backgroundJobs");
            return jobs.GetProperty("count").GetInt32() + ": " + string.Join(", ", jobs.GetProperty("items").EnumerateArray().Select(j =>
                $"{j.GetProperty("job").GetString()} {j.GetProperty("state").GetString()} {j.GetProperty("lastError").GetString()}".Trim()));
        }

        (await StatesAsync()).Should().Be("0: ledger_reconciliation ok, membership_lifecycle ok");
        await Database.ExecuteAsync(
            """
            INSERT INTO forge.job_checkpoints (id,branch_id,job_type,effective_through_gym_day,updated_at,last_successful_run_id)
            VALUES (@l,@b,'ledger_reconciliation',current_date,now()-interval '27 hours','r'),(@m,@b,'membership_lifecycle',current_date,now()-interval '1 hour','r');
            INSERT INTO forge.job_runs (id,branch_id,job_type,started_at,completed_at,effective_from_gym_day,effective_through_gym_day,status,processed_count,failed_count,safe_error_summary)
            VALUES (@r,@b,'membership_lifecycle',now(),now(),current_date,current_date,'partial',3,1,'23514 mem_1');
            """,
            ("l", NewId("jc")), ("m", NewId("jc")), ("r", NewId("jr")), ("b", owner.BranchId));
        (await StatesAsync()).Should().Be("2: ledger_reconciliation late, membership_lifecycle failing 23514 mem_1");
    }

    [Theory]
    [InlineData(null)]
    [InlineData("""{"graceDays":3}""")]
    [InlineData("""{"graceDays":-2,"renewalWindowDays":5}""")]
    public async Task Inactive_members_match_the_access_status_function(string? policies)
    {
        var owner = await Database.SeedSessionAsync();
        if (policies is not null)
        {
            await PolicyAsync(owner.BranchId, policies);
        }

        var (_, version) = await SeedPlanAsync(owner.BranchId);
        async Task MemberAsync(string status, params (int Start, int End, string Status)[] memberships)
        {
            var member = await SeedMemberAsync(owner.BranchId, status: status);
            foreach (var (start, end, membershipStatus) in memberships)
            {
                await SeedMembershipAsync(owner.BranchId, member, version, start, end, membershipStatus);
            }
        }

        await MemberAsync("active");
        await MemberAsync("active", (-10, 5, "active"));
        await MemberAsync("active", (-40, -2, "active"));
        await MemberAsync("active", (-40, -3, "active"));
        await MemberAsync("active", (-40, -4, "active"));
        await MemberAsync("active", (-10, 20, "frozen"));
        await MemberAsync("active", (3, 30, "scheduled"));
        await MemberAsync("active", (-60, -31, "expired"), (4, 30, "scheduled"));
        await MemberAsync("active", (-60, -31, "expired"));
        await MemberAsync("active", (-60, -31, "cancelled"));
        await MemberAsync("anonymized");

        var actual = (await GetAsync("/alerts", owner)).Body.GetProperty("inactiveMembers");
        var expected = await Database.ScalarAsync<string>(
            """
            SELECT concat_ws(',',count(*) FILTER (WHERE s IN ('expired','frozen','none')),count(*) FILTER (WHERE s='expired'),
              count(*) FILTER (WHERE s='frozen'),count(*) FILTER (WHERE s='none'))
            FROM (SELECT forge.member_access_status(branch_id,id,@d::date) AS s FROM forge.members WHERE branch_id=@b) x
            """,
            null, ("d", Today), ("b", owner.BranchId));
        string.Join(',', new[] { "count", "expired", "frozen", "noPlan" }.Select(name => actual.GetProperty(name).GetInt32())).Should().Be(expected);
    }

    [Fact]
    public async Task An_attempt_whose_payment_was_recorded_after_all_is_not_a_failed_payment()
    {
        var owner = await Database.SeedSessionAsync();
        var member = await SeedMemberAsync(owner.BranchId, "Payer");
        foreach (var (type, reference) in new[] { ("payment.authorized", "pay_kept"), ("payment.failed", "pay_kept"), ("payment.captured", "pay_lost") })
        {
            await Database.ExecuteAsync(
                """
                INSERT INTO forge.payment_webhook_events
                  (id,branch_id,provider,external_event_id,event_type,signature_verified,amount_minor,currency,reconciliation_status,payload_summary_json,received_at)
                VALUES (@i,@b,'razorpay',@i,@t,true,5000,'INR','unmatched',jsonb_build_object('externalRef',@r::text),now())
                """,
                ("i", "pwh_" + Guid.NewGuid().ToString("N")), ("b", owner.BranchId), ("t", type), ("r", reference));
        }

        await Database.ExecuteAsync(
            """
            INSERT INTO forge.payments (id,branch_id,member_id,amount_minor,currency,method,received_at,external_reference,recorded_by,created_at)
            VALUES (@p,@b,@m,5000,'INR','razorpay',now(),'pay_kept',@u,now())
            """,
            ("p", "pay_" + Guid.NewGuid().ToString("N")), ("b", owner.BranchId), ("m", member), ("u", owner.UserId));

        var failed = (await GetAsync("/alerts", owner)).Body.GetProperty("failedPayments");
        failed.GetProperty("count").GetInt32().Should().Be(1);
        failed.GetProperty("items")[0].GetProperty("eventType").GetString().Should().Be("payment.captured");
    }
}
