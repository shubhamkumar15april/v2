using Forge.SharedKernel.Access;
using NodaTime;

namespace Forge.SharedKernel.Identity;

/// <summary>
/// The authenticated Forge session bound to a request. Field-for-field equivalent of <c>Session</c> in domain/access.ts.
/// <see cref="Id"/> is the session row id: the sha256 hex of the <c>forge_session</c> cookie.
/// </summary>
public sealed record AuthenticatedSession(
    string Id,
    string UserId,
    string Role,
    string BranchId,
    string BranchName,
    string BranchCurrency,
    string BranchTimeZone,
    bool BranchClosed,
    string DisplayName,
    string Email,
    Instant ExpiresAt,
    bool MustChangePassword,
    string? MemberId,
    string? TrainerId,
    Guid? AuthUserId,
    Guid? AuthSessionId)
{
    private readonly SessionAccess? _access;

    /// <summary>What the person may do here. Without assignments it is what their one role always could.</summary>
    public SessionAccess Access
    {
        get => _access ?? SessionAccess.Of(Role, null, PermissionMode.Off);
        init => _access = value;
    }

    public bool MfaEnabled { get; init; }

    /// <summary>The organization asks for two-step sign-in and this person has not set it up yet.</summary>
    public bool NeedsTwoStepSetup => Access.TwoStepRequired && !MfaEnabled;

    public bool Can(string permission) => Access.Permissions.Contains(permission);

    /// <summary>What row-level security lets through; set while it is in use.</summary>
    public SessionReach? Reach { get; init; }

    /// <summary>Set when an API key made the request instead of a signed-in person.</summary>
    public ApiKeyGrant? ApiKey { get; init; }
}

/// <summary>Every branch the person may open, and the organization they are working in.</summary>
public sealed record SessionReach(string? OrganizationId, IReadOnlyList<string> BranchIds);
