using Forge.Modules.Biometrics.Domain;
using NodaTime;

namespace Forge.UnitTests.Modules.Biometrics;

/// <summary>
/// <see cref="PunchClassifier.Classify"/> restating biometric-punch-rules.test.ts: admitted, revoked, clock-skew,
/// unmapped, policy-rejected and cooldown punches, plus the unparseable-timestamp fallback.
/// </summary>
public sealed class PunchClassifierTests
{
    private static readonly Instant Now = Instant.FromUtc(2026, 12, 9, 6, 0); // 11:30 IST
    private static readonly PunchMapping Active = new("m_1", "active", "active");

    private static PunchClassification Classify(
        string raw, PunchMapping? mapping = null, bool revoked = false, Instant? lastCheckIn = null, bool unmapped = false) =>
        PunchClassifier.Classify(new PunchClassificationInput("Asia/Kolkata", raw, Now, 5, revoked, unmapped ? null : mapping ?? Active, lastCheckIn, 60));

    [Fact]
    public void A_recent_punch_by_an_active_member_is_admitted_on_the_branch_day()
    {
        var result = Classify("2026-12-09T11:28:00");
        result.IngestStatus.Should().Be("admitted");
        result.PunchGymDay.Should().Be("2026-12-09");
        result.PunchAt.Should().Be(Instant.FromUtc(2026, 12, 9, 5, 58));
        result.Reason.Should().Be("Admitted cleanly via biometric scan.");
    }

    [Fact]
    public void Revoked_devices_win_over_every_other_rule() =>
        Classify("2026-12-09T11:28:00", revoked: true).IngestStatus.Should().Be("revoked_device");

    [Fact]
    public void Punches_too_far_in_the_future_go_to_clock_skew_review()
    {
        var result = Classify("2026-12-09T11:45:00");
        result.IngestStatus.Should().Be("clock_skew_review");
        result.ClockSkewInvalid.Should().BeTrue();
        result.Reason.Should().Be("Punch timestamp is 15m ahead of server time (max 5m).");
    }

    [Fact]
    public void Unparseable_timestamps_use_server_time()
    {
        var result = Classify("not a time");
        result.IngestStatus.Should().Be("clock_skew_review");
        result.PunchAt.Should().Be(Now);
        result.Reason.Should().Be("Unparseable device punch timestamp.");
    }

    [Fact]
    public void Unmapped_users_and_inactive_access_need_review()
    {
        Classify("2026-12-09T11:25:00", unmapped: true).IngestStatus.Should().Be("unmapped");
        var frozen = Classify("2026-12-09T11:25:00", new PunchMapping("m_1", "active", "frozen"));
        frozen.IngestStatus.Should().Be("rejected_policy");
        frozen.Reason.Should().Be("Member access status is 'frozen' (active).");
    }

    [Fact]
    public void Punches_inside_the_cooldown_are_duplicates()
    {
        var result = Classify("2026-12-09T11:28:00", lastCheckIn: Instant.FromUtc(2026, 12, 9, 5, 38));
        result.IngestStatus.Should().Be("cooldown_duplicate");
        result.Reason.Should().Be("Within duplicate check-in cooldown (60m).");
    }
}
