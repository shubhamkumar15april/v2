using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Biometrics.Domain;

/// <summary>The mapped member behind a device user, with the access status on the punch day.</summary>
public sealed record PunchMapping(string MemberId, string MemberStatus, string AccessStatus);

/// <summary>Inputs to <see cref="PunchClassifier.Classify"/> (<c>PunchClassificationInput</c>).</summary>
public sealed record PunchClassificationInput(
    string BranchTimeZone,
    string PunchTimeRaw,
    Instant ServerNow,
    int MaxFutureSkewMinutes,
    bool DeviceRevoked,
    PunchMapping? Mapping,
    Instant? LastCheckInAt,
    int CooldownMinutes);

/// <summary>How a punch is recorded and when it happened (server time when the device time is unreadable).</summary>
public sealed record PunchClassification(string IngestStatus, Instant PunchAt, string PunchGymDay, bool ClockSkewInvalid, string Reason);

/// <summary>
/// Port of <c>classifyBiometricPunch()</c> (platform/biometric-punches.ts): the A22 hardware, clock-skew and access
/// policy rules applied to each TimeWatch punch, in the same order.
/// </summary>
public static class PunchClassifier
{
    public static PunchClassification Classify(PunchClassificationInput input)
    {
        ArgumentNullException.ThrowIfNull(input);
        var parsed = GymCalendar.ParseDeviceLocalPunchAt(input.BranchTimeZone, input.PunchTimeRaw);
        if (parsed is not { } punchAt)
        {
            return new PunchClassification(
                "clock_skew_review", input.ServerNow, GymCalendar.GymDay(input.BranchTimeZone, input.ServerNow), true, "Unparseable device punch timestamp.");
        }

        var punchGymDay = GymCalendar.GymDay(input.BranchTimeZone, punchAt);
        if (input.DeviceRevoked)
        {
            return new PunchClassification("revoked_device", punchAt, punchGymDay, false, "Biometric device credential is revoked.");
        }

        var skewMs = (punchAt - input.ServerNow).TotalMilliseconds;
        if (skewMs > input.MaxFutureSkewMinutes * 60_000d)
        {
            var minutes = (long)Math.Floor((skewMs / 60_000d) + 0.5);
            return new PunchClassification(
                "clock_skew_review",
                punchAt,
                punchGymDay,
                true,
                $"Punch timestamp is {minutes}m ahead of server time (max {input.MaxFutureSkewMinutes}m).");
        }

        if (input.Mapping is not { } mapping)
        {
            return new PunchClassification("unmapped", punchAt, punchGymDay, false, "Device UserID is not mapped to a Forge member.");
        }

        if (mapping.MemberStatus != "active" || mapping.AccessStatus != "active")
        {
            return new PunchClassification(
                "rejected_policy", punchAt, punchGymDay, false, $"Member access status is '{mapping.AccessStatus}' ({mapping.MemberStatus}).");
        }

        if (input.LastCheckInAt is { } last && punchAt >= last && (punchAt - last).TotalMilliseconds < input.CooldownMinutes * 60_000d)
        {
            return new PunchClassification(
                "cooldown_duplicate", punchAt, punchGymDay, false, $"Within duplicate check-in cooldown ({input.CooldownMinutes}m).");
        }

        return new PunchClassification("admitted", punchAt, punchGymDay, false, "Admitted cleanly via biometric scan.");
    }
}
