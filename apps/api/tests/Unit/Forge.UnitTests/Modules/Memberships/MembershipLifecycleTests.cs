using Forge.Modules.Memberships.Domain;
using NodaTime;

namespace Forge.UnitTests.Modules.Memberships;

/// <summary>The lifecycle planner without a database (the SQL parity lives in Forge.IntegrationTests/Plpgsql).</summary>
public sealed class MembershipLifecycleTests
{
    private static readonly LocalDate Today = new(2026, 12, 15);

    private static LocalDate D(int days) => Today.PlusDays(days);

    [Fact]
    public void Nothing_due_plans_nothing()
    {
        var memberships = new[] { new MembershipState("ms_1", "active", D(-5), D(25), null) };
        MembershipLifecycle.Plan(memberships, [], Today).Should().BeEmpty();
    }

    [Fact]
    public void Grace_days_delay_expiry_and_date_the_event_after_the_grace()
    {
        var inGrace = new MembershipState("ms_1", "active", D(-30), D(-3), null);
        MembershipLifecycle.Plan([inGrace], [], Today, graceDays: 3).Should().BeEmpty();
        inGrace.Status.Should().Be("active");

        var pastGrace = new MembershipState("ms_2", "active", D(-30), D(-4), null);
        MembershipLifecycle.Plan([pastGrace], [], Today, graceDays: 3).Should().Equal(new ExpireTransition("ms_2", D(0)));
    }

    [Fact]
    public void A_scheduled_membership_that_also_ended_is_activated_then_expired()
    {
        var membership = new MembershipState("ms_1", "scheduled", D(-20), D(-10), null);
        MembershipLifecycle.Plan([membership], [], Today).Should().Equal(
            new ActivateTransition("ms_1", D(-20)),
            new ExpireTransition("ms_1", D(-9)));
        membership.Status.Should().Be("expired");
    }

    [Fact]
    public void A_freeze_starts_and_resumes_with_the_remaining_days_added()
    {
        var membership = new MembershipState("ms_1", "active", D(-30), D(-4), null);
        var freeze = new FreezeState("frz_1", "ms_1", "scheduled", D(-6), D(-2), 1);
        var plan = MembershipLifecycle.Plan([membership], [freeze], Today);

        plan.Should().Equal(
            new FreezeTransition("ms_1", "frz_1", 3, D(-6)),
            new ResumeTransition("ms_1", "frz_1", D(-2), D(0)));
        (membership.Status, membership.EndDate, freeze.Status).Should().Be(("active", D(0), "resumed"));
    }

    [Fact]
    public void A_due_cancellation_closes_the_membership_at_its_effective_date_and_cancels_its_freezes()
    {
        var membership = new MembershipState("ms_1", "active", D(-20), D(40), D(-2));
        var freeze = new FreezeState("frz_1", "ms_1", "scheduled", D(5), D(15), 1);
        MembershipLifecycle.Plan([membership], [freeze], Today).Should().Equal(new CancelTransition("ms_1", D(-2), D(-2)));
        (membership.Status, membership.EndDate, freeze.Status).Should().Be(("cancelled", D(-2), "cancelled"));
    }

    [Fact]
    public void A_cancellation_before_the_start_ends_on_the_start_date()
    {
        var membership = new MembershipState("ms_1", "scheduled", D(-1), D(30), D(-3));
        MembershipLifecycle.Plan([membership], [], Today);
        membership.EndDate.Should().Be(D(-1));
    }

    [Fact]
    public void A_freeze_starting_after_the_membership_end_is_never_applied()
    {
        var membership = new MembershipState("ms_1", "active", D(-30), D(-10), null);
        var freeze = new FreezeState("frz_1", "ms_1", "scheduled", D(-5), D(5), 1);
        MembershipLifecycle.Plan([membership], [freeze], Today).Should().Equal(new ExpireTransition("ms_1", D(-9)));
        freeze.Status.Should().Be("scheduled");
    }
}
