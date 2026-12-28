using Forge.Modules.Memberships.Application.Access;
using Forge.Modules.Memberships.Application.Lifecycle;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.IntegrationTests.Plpgsql;

/// <summary>
/// The membership functions of 20261207000400_membership_lifecycle.sql and 20261207000300_member_operations.sql
/// against their C# replacements in Forge.Modules.Memberships, on the same rows.
/// </summary>
[Collection(ParityCollection.Name)]
public sealed class MembershipParityTests(ParityDatabase database) : ParityHarness(database)
{
    /// <summary>One member per lifecycle path, including multi-round chains.</summary>
    private async Task<SeededSession> SeedLifecycleBranchAsync()
    {
        var owner = await Database.SeedSessionAsync();
        var version = await SeedPlanVersionAsync(owner.BranchId);

        // Scheduled start that has come.
        var starts = await SeedMemberAsync(owner.BranchId);
        await SeedMembershipAsync(owner, version, starts, -2, 30, "scheduled");

        // Active membership that ended five days ago.
        var ended = await SeedMemberAsync(owner.BranchId);
        await SeedMembershipAsync(owner, version, ended, -40, -5, "active");

        // Scheduled freeze that has started.
        var freezes = await SeedMemberAsync(owner.BranchId);
        var frozen = await SeedMembershipAsync(owner, version, freezes, -10, 20, "active");
        await SeedFreezeAsync(owner, frozen, -3, 10, 1, "scheduled");

        // Active freeze whose resume date has passed.
        var resumes = await SeedMemberAsync(owner.BranchId);
        var resumed = await SeedMembershipAsync(owner, version, resumes, -30, -10, "frozen");
        await SeedFreezeAsync(owner, resumed, -12, -1, 5, "active");

        // Cancellation effective two days ago, with a scheduled freeze and bookings before and after the cut-off.
        var cancels = await SeedMemberAsync(owner.BranchId);
        var cancelled = await SeedMembershipAsync(owner, version, cancels, -20, 40, "active", cancelEffective: -2);
        await SeedFreezeAsync(owner, cancelled, 5, 15, 1, "scheduled");
        await SeedBookingAsync(owner, cancels, -5);
        await SeedBookingAsync(owner, cancels, 3);
        await SeedBookingAsync(owner, cancels, 4, "waitlisted");

        // Chain: a scheduled membership that started and ended in the past (activated, then expired).
        var chain = await SeedMemberAsync(owner.BranchId);
        await SeedMembershipAsync(owner, version, chain, -20, -10, "scheduled");

        // Chain: freeze, then resume, then still active.
        var cycle = await SeedMemberAsync(owner.BranchId);
        var cycled = await SeedMembershipAsync(owner, version, cycle, -30, -4, "active");
        await SeedFreezeAsync(owner, cycled, -6, -2, 1, "scheduled");

        // Nothing due.
        var quiet = await SeedMemberAsync(owner.BranchId);
        await SeedMembershipAsync(owner, version, quiet, -5, 25, "active");
        await SeedMemberAsync(owner.BranchId, status: "anonymized");
        return owner;
    }

    [Fact]
    public async Task Lifecycle_job_matches_run_membership_lifecycle()
    {
        var owner = await SeedLifecycleBranchAsync();
        var before = await SnapshotAsync(MembershipSnapshot, ("b", owner.BranchId));

        var (_, expected) = await RunSqlAsync("SELECT forge.run_membership_lifecycle()", MembershipSnapshot, ("b", owner.BranchId));
        await RunCSharpAsync<MembershipLifecycleTask, int>(task => task.RunAsync(CancellationToken.None));
        var actual = await SnapshotAsync(MembershipSnapshot, ("b", owner.BranchId));

        actual.Should().Be(expected);
        actual.Should().NotBe(before);
        foreach (var type in new[] { "activated", "expired", "frozen", "resumed", "cancelled" })
        {
            actual.Should().Contain($"\"{type}\"", $"the fixture must exercise the {type} path");
        }

        actual.Should().Contain("\"completed\"");
    }

    [Fact]
    public async Task One_failing_member_leaves_the_others_saved_in_both()
    {
        var owner = await Database.SeedSessionAsync();
        var version = await SeedPlanVersionAsync(owner.BranchId);
        await SeedMembershipAsync(owner, version, await SeedMemberAsync(owner.BranchId), -40, -5, "active");
        var bad = await SeedMemberAsync(owner.BranchId);
        var refused = await SeedMembershipAsync(owner, version, bad, -40, -5, "active");
        var rule = NewId("ck");
        await ExecAsync($"ALTER TABLE forge.membership_events ADD CONSTRAINT {rule} CHECK (membership_id<>'{refused}') NOT VALID");
        try
        {
            var (_, expected) = await RunSqlAsync("SELECT forge.run_membership_lifecycle()", MembershipSnapshot, ("b", owner.BranchId));
            await RunCSharpAsync<MembershipLifecycleTask, int>(task => task.RunAsync(CancellationToken.None));

            var actual = await SnapshotAsync(MembershipSnapshot, ("b", owner.BranchId));
            actual.Should().Be(expected);
            actual.Should().Contain("\"partial\"").And.Contain($"23514 {bad}").And.Contain("\"expired\"").And.Contain("\"checkpoints\": []", "the next run tries again");
        }
        finally
        {
            await ExecAsync($"ALTER TABLE forge.membership_events DROP CONSTRAINT {rule}");
        }
    }

    [Fact]
    public async Task Reconcile_member_matches_for_a_future_day_with_its_count()
    {
        var owner = await SeedLifecycleBranchAsync();
        var future = GymCalendar.AddDays(Today, 60);
        var members = await Database.ScalarAsync<string[]>(
            "SELECT array_agg(id ORDER BY id) FROM forge.members WHERE branch_id=@b", null, ("b", owner.BranchId));

        foreach (var member in members!)
        {
            var (count, expected) = await RunSqlAsync(
                "SELECT forge.reconcile_member(@b,@m,@d::date,@z)", MembershipSnapshot, ("b", owner.BranchId), ("m", member), ("d", future), ("z", Zone));
            var actualCount = await RunCSharpAsync<ReconcileMember, int>(
                r => r.ExecuteAsync(owner.BranchId, member, GymCalendar.ParseDate(future), Zone, CancellationToken.None));
            var actual = await SnapshotAsync(MembershipSnapshot, ("b", owner.BranchId));

            actualCount.ToString(System.Globalization.CultureInfo.InvariantCulture).Should().Be(count, $"member {member}");
            actual.Should().Be(expected, $"member {member}");
        }
    }

    [Fact]
    public async Task Cancel_membership_keeps_bookings_covered_by_another_live_membership()
    {
        var owner = await Database.SeedSessionAsync();
        var version = await SeedPlanVersionAsync(owner.BranchId);
        var member = await SeedMemberAsync(owner.BranchId);
        var current = await SeedMembershipAsync(owner, version, member, -10, 5, "active");
        await SeedMembershipAsync(owner, version, member, 6, 40, "scheduled");
        var uncovered = await SeedBookingAsync(owner, member, 2);
        var renewalDay = await SeedBookingAsync(owner, member, 9);
        var cutoff = GymCalendar.BranchLocalToUtc(Zone, Today);

        var (end, expected) = await RunSqlAsync(
            "SELECT forge.cancel_membership(@b,@s,@e::date,@c,@u)::text",
            MembershipSnapshot,
            ("b", owner.BranchId), ("s", current), ("e", Today), ("c", cutoff.ToDateTimeUtc()), ("u", owner.UserId));
        var actualEnd = await RunCSharpAsync<CancelMembership, LocalDate?>(
            c => c.ExecuteAsync(owner.BranchId, current, GymCalendar.ParseDate(Today), cutoff, owner.UserId, CancellationToken.None));

        (actualEnd is { } d ? d.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture) : null).Should().Be(end);
        (await SnapshotAsync(MembershipSnapshot, ("b", owner.BranchId))).Should().Be(expected);
        (await Database.ScalarAsync<string>("SELECT status FROM forge.bookings WHERE id=@id", null, ("id", uncovered))).Should().Be("cancelled");
        (await Database.ScalarAsync<string>("SELECT status FROM forge.bookings WHERE id=@id", null, ("id", renewalDay)))
            .Should().Be("booked", "the scheduled renewal covers that class day");
    }

    [Fact]
    public async Task Cancel_membership_matches_including_bookings_freezes_and_repeat_calls()
    {
        var owner = await Database.SeedSessionAsync();
        var version = await SeedPlanVersionAsync(owner.BranchId);
        var member = await SeedMemberAsync(owner.BranchId);
        var membership = await SeedMembershipAsync(owner, version, member, -10, 50, "active");
        await SeedFreezeAsync(owner, membership, 10, 20, 1, "scheduled");
        await SeedBookingAsync(owner, member, 1);
        await SeedBookingAsync(owner, member, 9);
        var effective = GymCalendar.AddDays(Today, 5);
        var cutoff = GymCalendar.BranchLocalToUtc(Zone, GymCalendar.AddDays(Today, 5));

        for (var attempt = 0; attempt < 2; attempt++)
        {
            var (end, expected) = await RunSqlAsync(
                "SELECT forge.cancel_membership(@b,@s,@e::date,@c,@u)::text",
                MembershipSnapshot,
                ("b", owner.BranchId), ("s", membership), ("e", effective), ("c", cutoff.ToDateTimeUtc()), ("u", owner.UserId));
            var actualEnd = await RunCSharpAsync<CancelMembership, LocalDate?>(
                c => c.ExecuteAsync(owner.BranchId, membership, GymCalendar.ParseDate(effective), cutoff, owner.UserId, CancellationToken.None));

            (actualEnd is { } d ? d.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture) : null).Should().Be(end, $"attempt {attempt}");
            (await SnapshotAsync(MembershipSnapshot, ("b", owner.BranchId))).Should().Be(expected, $"attempt {attempt}");
        }
    }

    [Fact]
    public async Task Grace_days_extend_access_and_delay_expiry_in_both_versions()
    {
        var owner = await Database.SeedSessionAsync();
        await ExecAsync(
            """
            INSERT INTO forge.settings (branch_id,key,value,version,updated_by,updated_at)
            VALUES (@b,'policies','{"graceDays":7}'::jsonb,1,@u,now())
            ON CONFLICT (branch_id,key) DO UPDATE SET value=forge.settings.value||'{"graceDays":7}'::jsonb
            """,
            ("b", owner.BranchId),
            ("u", owner.UserId));
        var version = await SeedPlanVersionAsync(owner.BranchId);
        var inGrace = await SeedMemberAsync(owner.BranchId);
        await SeedMembershipAsync(owner, version, inGrace, -40, -5, "active");
        var pastGrace = await SeedMemberAsync(owner.BranchId);
        await SeedMembershipAsync(owner, version, pastGrace, -40, -10, "active");
        string[] ids = [inGrace, pastGrace];

        foreach (var offset in new[] { 0, 2, 3 })
        {
            var day = GymCalendar.AddDays(Today, offset);
            var actual = await RunCSharpAsync<MemberAccessStatuses, IReadOnlyDictionary<string, string>>(
                s => s.GetAsync(owner.BranchId, ids, GymCalendar.ParseDate(day), CancellationToken.None));
            foreach (var id in ids)
            {
                var expected = await Database.ScalarAsync<string>(
                    "SELECT forge.member_access_status(@b,@m,@d::date)", null, ("b", owner.BranchId), ("m", id), ("d", day));
                actual.GetValueOrDefault(id).Should().Be(expected, $"member {id} on {day}");
            }

            actual[inGrace].Should().Be(offset <= 2 ? "active" : "expired", "ended 5 days ago with 7 grace days");
        }

        foreach (var member in ids)
        {
            var (count, expected) = await RunSqlAsync(
                "SELECT forge.reconcile_member(@b,@m,@d::date,@z)", MembershipSnapshot, ("b", owner.BranchId), ("m", member), ("d", Today), ("z", Zone));
            var actualCount = await RunCSharpAsync<ReconcileMember, int>(
                r => r.ExecuteAsync(owner.BranchId, member, GymCalendar.ParseDate(Today), Zone, CancellationToken.None));
            var actual = await SnapshotAsync(MembershipSnapshot, ("b", owner.BranchId));

            actualCount.ToString(System.Globalization.CultureInfo.InvariantCulture).Should().Be(count, $"member {member}");
            actual.Should().Be(expected, $"member {member}");
            count.Should().Be(member == inGrace ? "0" : "1");
        }

        var expiredOn = await Database.ScalarAsync<string>(
            "SELECT occurred_on::text FROM forge.membership_events e JOIN forge.memberships s ON s.id=e.membership_id WHERE s.member_id=@m AND e.type='expired'",
            null,
            ("m", pastGrace));
        expiredOn.Should().Be(GymCalendar.AddDays(Today, -2), "end_date + grace + 1");
    }

    [Fact]
    public async Task Member_access_status_matches_for_every_combination()
    {
        var owner = await Database.SeedSessionAsync();
        var version = await SeedPlanVersionAsync(owner.BranchId);
        var ids = new List<string>();
        async Task<string> Member(string status = "active")
        {
            var id = await SeedMemberAsync(owner.BranchId, status);
            ids.Add(id);
            return id;
        }

        await SeedMembershipAsync(owner, version, await Member(), -5, 5, "active");
        await SeedMembershipAsync(owner, version, await Member(), 1, 5, "active");
        await SeedMembershipAsync(owner, version, await Member(), -5, 5, "frozen");
        await SeedMembershipAsync(owner, version, await Member(), 3, 9, "scheduled");
        await SeedMembershipAsync(owner, version, await Member(), -3, 9, "scheduled");
        await SeedMembershipAsync(owner, version, await Member(), -30, -10, "expired");
        await SeedMembershipAsync(owner, version, await Member(), -30, -10, "cancelled");
        await Member();
        await SeedMembershipAsync(owner, version, await Member("anonymized"), -5, 5, "active");
        var mixed = await Member();
        await SeedMembershipAsync(owner, version, mixed, -60, -31, "expired");
        await SeedMembershipAsync(owner, version, mixed, -30, 10, "active");
        ids.Add("mem_not_in_branch");

        foreach (var offset in new[] { 0, 2, 20 })
        {
            var day = GymCalendar.AddDays(Today, offset);
            var actual = await RunCSharpAsync<MemberAccessStatuses, IReadOnlyDictionary<string, string>>(
                s => s.GetAsync(owner.BranchId, ids, GymCalendar.ParseDate(day), CancellationToken.None));
            foreach (var id in ids)
            {
                var expected = await Database.ScalarAsync<string>(
                    "SELECT forge.member_access_status(@b,@m,@d::date)", null, ("b", owner.BranchId), ("m", id), ("d", day));
                actual.GetValueOrDefault(id).Should().Be(expected, $"member {id} on {day}");
            }
        }
    }
}
