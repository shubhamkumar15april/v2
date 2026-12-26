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
    /// <summary>Set when an API key made the request instead of a signed-in person.</summary>
    public ApiKeyGrant? ApiKey { get; init; }
}
