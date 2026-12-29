using System.Collections.Frozen;

namespace Forge.SharedKernel.Identity;

/// <summary>The audit actions that are about somebody's own account.</summary>
public static class AccountEvents
{
    public const string SignedIn = "auth.signed_in";
    public const string SignInFailed = "auth.sign_in_failed";
    public const string StepUpFailed = "auth.step_up_failed";

    /// <summary>What the holder of an account is told about, because somebody else may have done it (<c>toldAbout</c>).</summary>
    public static FrozenSet<string> Told { get; } = FrozenSet.Create(
        StringComparer.Ordinal,
        "user.password_changed",
        "user.password_recovered",
        "user.password_reset",
        "user.email_changed",
        "auth.mfa_enabled",
        "auth.mfa_disabled",
        "auth.mfa_reset",
        "auth.mfa_recovery_codes_replaced",
        "role.assigned",
        "role.revoked",
        "role.expired",
        "role.permissions_changed");
}
