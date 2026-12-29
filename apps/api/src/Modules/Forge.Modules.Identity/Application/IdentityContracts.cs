using System.Text.Json.Serialization;
using Forge.Application.Abstractions;
using NodaTime;

namespace Forge.Modules.Identity.Application;

/// <summary>
/// The user shown to the browser (<c>sessionUser()</c>). Permissions are the screen names of the first version, then the keys.
/// </summary>
public sealed record SessionUser(
    string Id, string DisplayName, string Role, IReadOnlyList<string> Permissions, IReadOnlyList<SessionRole> Roles,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] SessionOrganization? Organization);

public sealed record SessionRole(string Key, string Name);

public sealed record SessionOrganization(string Id, string Name);

/// <summary>A newly issued session (<c>issue()</c>).</summary>
public sealed record IssuedSession(SessionUser User, bool MustChangePassword, string ExpiresAt, string CsrfToken);

/// <summary><c>GET /session</c>; <paramref name="Initialized"/> is false until the first branch and Owner exist.</summary>
public sealed record SessionState(
    bool Initialized, bool Authenticated, SessionUser? User, string? BranchId, string? BranchName,
    string? BranchCurrency, string? BranchTimeZone, bool BranchClosed, string? ExpiresAt, string CsrfToken,
    bool MustChangePassword, MfaStatus? Mfa, bool EmailCodes, bool TwoStepSetupRequired);

/// <summary><c>POST /auth/otp</c>, <c>/auth/recovery</c> and <c>/me/email-verification</c>.</summary>
public sealed record EmailCodeRequested(bool Requested);

/// <summary><c>POST /auth/recovery/confirm</c>.</summary>
public sealed record PasswordRecovered(bool Changed);

/// <summary><c>POST /me/email-verification/confirm</c>.</summary>
public sealed record EmailVerified(string EmailVerifiedAt);

public sealed record AccountRole(string Role, string RoleName, string? BranchName);

public sealed record AccountSession(string Id, bool Current, string CreatedAt, string LastSeenAt, string? ClientSummary);

/// <summary><c>GET /me/account</c>.</summary>
public sealed record AccountView(
    string DisplayName, string Email, int Version, string? LastLoginAt, string? EmailVerifiedAt, bool EmailCodes, MfaStatus? Mfa,
    IReadOnlyList<AccountRole> Roles, IReadOnlyList<AccountSession> Sessions, IReadOnlyList<AccountActivity> Activity, bool TwoStepRequired);

/// <summary>Something that happened to an account: its holder can tell when it was not them.</summary>
public sealed record AccountActivity(string Id, string Action, string OccurredAt, string? IpAddress, string? Method, bool Locked, bool ByMe);

/// <summary><c>PATCH /me/account</c>.</summary>
public sealed record AccountUpdated(string DisplayName, int Version);

public sealed record ProfileRow(string DisplayName, string Email, int Version, string? LastLoginAt, string? EmailVerifiedAt);

public sealed record SetupBranch(string Id, string Name);

public sealed record SetupOwner(string Id, string Email);

/// <summary><c>POST /setup</c>.</summary>
public sealed record SetupCompleted(SetupBranch Branch, SetupOwner Owner);

/// <summary><c>POST /auth/login</c>: either an MFA challenge or a session.</summary>
public sealed record LoginResult(
    bool MfaRequired, string? MfaChallengeToken, SessionUser? User, bool MustChangePassword, string? ExpiresAt, string CsrfToken);

/// <summary><c>POST /auth/logout</c>.</summary>
public sealed record LoggedOut(string CsrfToken);

/// <summary><c>POST /auth/change-password</c>.</summary>
public sealed record PasswordChanged(bool Changed, string CsrfToken);

/// <summary><c>POST /auth/switch-branch</c>.</summary>
public sealed record BranchSwitched(string BranchId, string BranchName, string Currency, string TimeZone);

/// <summary>The signed-in user's two-step sign-in, part of <c>GET /session</c>.</summary>
public sealed record MfaStatus(bool MfaEnabled, string? VerifiedAt, int RemainingRecoveryCodes);

/// <summary><c>POST /auth/mfa/setup</c>.</summary>
public sealed record MfaSetup(string SecretBase32, string OtpauthUri);

/// <summary><c>POST /auth/mfa/verify</c>.</summary>
public sealed record MfaEnabled(bool Enabled, IReadOnlyList<string> RecoveryCodes, string CsrfToken, string ExpiresAt);

/// <summary><c>POST /auth/mfa/disable</c>: this session's new token; every other session has ended.</summary>
public sealed record MfaDisabled(bool Enabled, string CsrfToken, string ExpiresAt);

/// <summary><c>POST /auth/mfa/recovery-codes</c>: shown once; the earlier codes no longer work.</summary>
public sealed record MfaRecoveryCodes(IReadOnlyList<string> RecoveryCodes);

/// <summary><c>POST /users/{id}/mfa-reset</c>.</summary>
public sealed record MfaReset(bool Reset);

/// <summary>A user row as identity/session.ts reads it (<c>User</c>).</summary>
public sealed record UserRecord(
    string Id,
    string DisplayName,
    string Role,
    string? AuthUserId,
    string Email,
    bool MfaEnabled,
    bool MustChangePassword,
    string Status,
    bool AuthChangePending,
    string? AuthPasswordVersion,
    string? AuthSelfChange,
    Instant? LockedUntil,
    Instant? TemporaryPasswordExpiresAt);

/// <summary>A target account of admin.ts (<c>Account</c>).</summary>
public sealed record AccountRecord(
    string Id, string Email, string DisplayName, string Role, string Status, bool MustChangePassword, bool MfaEnabled, string? MemberId, string? TrainerId, int Version,
    string? AuthUserId);

/// <summary>A row of <c>GET /users</c>.</summary>
public sealed record UserListItem(
    string Id, string Email, string DisplayName, string Role, string Status, bool MustChangePassword, bool MfaEnabled, string? MemberId, string? TrainerId, int Version,
    string CreatedAt, IReadOnlyList<string> BranchIds, string? TemporaryPasswordExpiresAt);

public sealed record UserCursor(string CreatedAt, string Id);

public sealed record UserPage(IReadOnlyList<UserListItem> Items, string? NextCursor);

public sealed record CreatedUser(
    string Id, string Email, string DisplayName, string Role, string Status, bool MustChangePassword, int Version, IReadOnlyList<string> BranchIds);

/// <summary><c>POST /users</c>.</summary>
public sealed record UserCreated(CreatedUser User, string TemporaryPassword, string? TemporaryPasswordExpiresAt);

/// <summary><c>PUT /users/{id}/branches</c>.</summary>
public sealed record UserBranchesChanged(string Id, int Version, IReadOnlyList<string> BranchIds);

/// <summary><c>PATCH /users/{id}</c>.</summary>
public sealed record UserUpdated(string Id, string DisplayName, string Role, string Status, int Version);

/// <summary><c>POST /users/{id}/reset-password</c>.</summary>
public sealed record UserPasswordReset(string Id, string TemporaryPassword, string? TemporaryPasswordExpiresAt, bool MustChangePassword);

public sealed record UserSessionItem(
    string Id, string SessionId, string CreatedAt, string LastSeenAt, string IdleExpiresAt, string AbsoluteExpiresAt, string? ClientSummary);

/// <summary><c>GET /users/{id}/sessions</c>.</summary>
public sealed record UserSessions(IReadOnlyList<UserSessionItem> Items);

/// <summary><c>POST /users/{id}/sessions/{sessionId}/revoke</c>.</summary>
public sealed record SessionRevoked(bool Revoked);

public sealed record NewUser(
    string Id, string Email, string DisplayName, string? AuthUserId, string Role, bool MustChangePassword, string SecurityStamp, string? MemberId, string? TrainerId,
    Instant CreatedAt);

public sealed record NewSession(
    string Id, string UserId, string BranchId, string AuthSessionId, Instant CreatedAt, Instant AbsoluteExpiresAt, Instant IdleExpiresAt, string ClientSummary);

public sealed record NewBranch(string Id, string Name, string TimeZone, string Currency, string DefaultCountryCode, int FinancialYearStartMonth, Instant CreatedAt);

public sealed record SwitchTarget(string Id, string Name, string Currency, string TimeZone);

/// <summary>An open MFA challenge with its user and verified secret.</summary>
public sealed record ChallengeAccount(UserRecord User, string ChallengeId, string SecretEnvelope);

/// <summary>SQL of identity/*.ts and the accounts half of admin.ts.</summary>
public interface IIdentityStore
{
    Task LockAsync(string key, CancellationToken ct);

    Task<bool> AnyBranchAsync(CancellationToken ct);

    Task<string?> SetupTokenAsync(string tokenHash, CancellationToken ct);

    Task UseSetupTokenAsync(string id, CancellationToken ct);

    Task InsertBranchAsync(NewBranch branch, CancellationToken ct);

    Task InsertPoliciesAsync(string branchId, string policiesJson, string userId, Instant now, CancellationToken ct);

    Task InsertUserAsync(NewUser user, IReadOnlyList<string> branchIds, CancellationToken ct);

    Task<UserRecord?> UserByEmailAsync(string email, CancellationToken ct);

    Task<bool> EmailExistsAsync(string email, CancellationToken ct);

    /// <summary>Counts a wrong answer; true when it is the one that locks the account.</summary>
    Task<bool> RecordFailedLoginAsync(string userId, CancellationToken ct);

    /// <summary>Somebody at sign-in, when no session says where they work: the account itself, recorded in its first branch.</summary>
    Task<AuditActor?> AccountActorAsync(string userId, CancellationToken ct);

    /// <summary>The newest of these audit actions about an account.</summary>
    Task<IReadOnlyList<AccountActivity>> ActivityAsync(string userId, IReadOnlyList<string> actions, CancellationToken ct);

    Task<UserRecord?> LockLoginUserAsync(string userId, string authUserId, CancellationToken ct);

    Task<UserRecord?> LockUserAsync(string userId, CancellationToken ct);

    Task FinishSelfChangeAsync(string userId, bool completed, string change, CancellationToken ct);

    Task<string?> FirstBranchAsync(string userId, CancellationToken ct);

    Task ResetFailuresAsync(string userId, CancellationToken ct);

    Task InsertChallengeAsync(string id, string userId, string tokenHash, string authSessionId, CancellationToken ct);

    Task TouchLastLoginAsync(string userId, CancellationToken ct);

    Task<string?> SessionBranchAsync(string userId, string? preferredBranch, CancellationToken ct);

    Task InsertSessionAsync(NewSession session, CancellationToken ct);

    Task<bool> SessionActiveAsync(string sessionId, CancellationToken ct);

    Task BeginSelfChangeAsync(string userId, string operation, CancellationToken ct);

    Task<bool> SelfChangePendingAsync(string userId, string operation, CancellationToken ct);

    Task CompleteSelfChangeAsync(string userId, string operation, CancellationToken ct);

    Task<SwitchTarget?> BranchAsync(string branchId, CancellationToken ct);

    Task AddUserBranchAsync(string userId, string branchId, CancellationToken ct);

    Task<bool> HasBranchAsync(string userId, string branchId, CancellationToken ct);

    Task<bool> SetActiveBranchAsync(string sessionId, string branchId, CancellationToken ct);

    Task<AccountRecord?> AccountAsync(string userId, string branchId, bool crossBranch, bool forUpdate, CancellationToken ct);

    Task NameOrganizationAsync(string organizationId, string name, CancellationToken ct);

    Task<IReadOnlyList<string>> UserBranchesAsync(string userId, CancellationToken ct);

    Task<bool> HasOtherBranchAsync(string userId, string branchId, CancellationToken ct);

    Task<bool> WouldOrphanBranchAsync(string userId, IReadOnlyList<string> remaining, CancellationToken ct);

    Task<int> ExistingBranchCountAsync(IReadOnlyList<string> branchIds, CancellationToken ct);

    Task<bool> LinkableMemberAsync(string memberId, IReadOnlyList<string> branchIds, CancellationToken ct);

    Task<bool> LinkableTrainerAsync(string trainerId, IReadOnlyList<string> branchIds, CancellationToken ct);

    Task<IReadOnlyList<UserListItem>> UsersAsync(
        bool allBranches, string branchId, IReadOnlyList<string>? readableBranches, string? pattern, UserCursor? after, int take, CancellationToken ct);

    Task ReplaceBranchesAsync(string userId, IReadOnlyList<string> branchIds, CancellationToken ct);

    /// <summary>Setting a status (even the same one) also rotates the security stamp and clears a sign-in lock.</summary>
    /// <summary>Whether the trainer can be assigned members and classes; follows the trainer's login.</summary>
    Task SetTrainerStatusAsync(string trainerId, string status, CancellationToken ct);

    Task UpdateProfileAsync(
        string userId, string displayName, string role, string securityStamp, string status, bool statusGiven, CancellationToken ct);

    Task BeginPasswordResetAsync(string userId, string operation, CancellationToken ct);

    Task<bool> PasswordResetPendingAsync(string userId, string operation, CancellationToken ct);

    Task CompletePasswordResetAsync(string userId, string operation, CancellationToken ct);

    /// <summary>Starts the 72 hours a temporary password works; null while the database has no column for it.</summary>
    Task<Instant?> StartTemporaryPasswordAsync(string userId, CancellationToken ct);

    Task<IReadOnlyList<UserSessionItem>> SessionsAsync(string userId, CancellationToken ct);

    Task<MfaStatus?> MfaStatusAsync(string userId, CancellationToken ct);

    Task SaveMfaSecretAsync(string id, string userId, string envelope, CancellationToken ct);

    Task<string?> UnverifiedMfaSecretAsync(string userId, CancellationToken ct);

    Task EnableMfaAsync(string userId, IReadOnlyList<(string Id, string Hash)> recoveryCodes, CancellationToken ct);

    Task<ChallengeAccount?> ChallengeAsync(string tokenHash, string authSessionId, string authUserId, CancellationToken ct);

    Task<bool> UseRecoveryCodeAsync(string userId, string codeHash, CancellationToken ct);

    Task ConsumeChallengeAsync(string challengeId, CancellationToken ct);

    Task<bool> TotpReplayedAsync(string userId, long totpStep, CancellationToken ct);

    Task<UserRecord?> BranchUserAsync(string userId, string branchId, CancellationToken ct);

    /// <summary>Takes the authenticator, its recovery codes and every challenge and session that rests on them away.</summary>
    Task RemoveMfaAsync(string userId, string reason, CancellationToken ct);

    /// <summary>Puts these codes in place of any the person had.</summary>
    Task ReplaceRecoveryCodesAsync(string userId, IReadOnlyList<(string Id, string Hash)> recoveryCodes, CancellationToken ct);

    /// <summary>
    /// The account that may use a code before signing in. Its address was typed in by somebody else, so a sign-in code
    /// needs one the person has proved, and a new password an account that has been used.
    /// </summary>
    Task<UserRecord?> CodeUserAsync(string email, bool signIn, CancellationToken ct);

    /// <summary>Records that the person reads this address; <paramref name="again"/> replaces an earlier time.</summary>
    Task<string> ProveEmailAsync(string userId, bool again, CancellationToken ct);

    Task<ProfileRow?> ProfileAsync(string userId, CancellationToken ct);

    Task<IReadOnlyList<AccountSession>> OwnSessionsAsync(string userId, string currentId, CancellationToken ct);

    Task<IReadOnlyDictionary<string, string>> BranchNamesAsync(IReadOnlyList<string> branchIds, CancellationToken ct);

    Task<int?> LockVersionAsync(string userId, CancellationToken ct);

    Task RenameUserAsync(string userId, string displayName, CancellationToken ct);
}
