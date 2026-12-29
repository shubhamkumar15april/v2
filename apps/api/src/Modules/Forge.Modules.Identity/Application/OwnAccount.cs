using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Identity.Application;

/// <summary>My Account (identity/account.ts): the person, how they sign in, what they hold and where they are signed in.</summary>
public sealed class OwnAccount(
    IIdentityStore store,
    IUserSessions sessions,
    IRoleAssignments assignments,
    PermissionMode mode,
    EmailCodeSetting emailCodes,
    ICurrentSession currentSession,
    IUnitOfWork unitOfWork,
    IAuditWriter audit)
{
    private static readonly string[] Activity = [AccountEvents.SignedIn, AccountEvents.SignInFailed, AccountEvents.StepUpFailed, .. AccountEvents.Told];

    /// <summary><c>GET /me/account</c>.</summary>
    public async Task<AccountView> ReadAsync(QueryValues query, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var session = currentSession.Require();
        var profile = await store.ProfileAsync(session.UserId, ct).ConfigureAwait(false) ?? throw Problem.Missing("Account not found.");
        var sessions = await store.OwnSessionsAsync(session.UserId, session.Id, ct).ConfigureAwait(false);
        IReadOnlyList<(string Role, string? BranchId)> held = mode.UsesAssignments && session.Access.OrganizationId is { } organization
            ? [.. (await assignments.LiveAsync(organization, session.UserId, forUpdate: false, ct).ConfigureAwait(false)).Select(a => (a.Role, a.BranchId))]
            : [(session.Role, session.BranchId)];
        var names = await store.BranchNamesAsync([.. held.Select(a => a.BranchId).OfType<string>()], ct).ConfigureAwait(false);
        return new AccountView(
            profile.DisplayName, profile.Email, profile.Version, profile.LastLoginAt, profile.EmailVerifiedAt, emailCodes.On,
            await store.MfaStatusAsync(session.UserId, ct).ConfigureAwait(false),
            [.. held.Select(a => new AccountRole(
                a.Role, PermissionCatalogue.Role(a.Role)?.Name ?? a.Role, a.BranchId is null ? null : names.GetValueOrDefault(a.BranchId)))],
            sessions,
            // Their own doing and what was done to their account, so that they can tell when it was not them.
            await store.ActivityAsync(session.UserId, Activity, ct).ConfigureAwait(false),
            session.Access.TwoStepRequired);
    }

    /// <summary><c>PATCH /me/account</c>.</summary>
    public Task<AccountUpdated> UpdateAsync(JsonElement body, string? ifMatch, CancellationToken ct)
    {
        var session = currentSession.Require();
        var displayName = Input.RequiredString(Input.Get(Input.RequireObject(body), "displayName"), "displayName");
        return unitOfWork.InTransactionAsync(
            async tx =>
            {
                var version = await store.LockVersionAsync(session.UserId, tx).ConfigureAwait(false) ?? throw Problem.Missing("Account not found.");
                EntityVersion.Match(ifMatch, version);
                await store.RenameUserAsync(session.UserId, displayName, tx).ConfigureAwait(false);
                await audit.WriteAsync("user.profile_changed", "user", session.UserId, cancellationToken: tx).ConfigureAwait(false);
                return new AccountUpdated(displayName, version + 1);
            },
            ct);
    }

    /// <summary><c>POST /me/sessions/{id}/revoke</c>.</summary>
    public Task<SessionRevoked> EndSessionAsync(string sessionId, CancellationToken ct)
    {
        var session = currentSession.Require();
        if (sessionId == session.Id)
        {
            throw Problem.Conflict("Use Sign out to end the session you are using.");
        }

        return unitOfWork.InTransactionAsync(
            async tx =>
            {
                if (!await sessions.EndAsync(sessionId, session.UserId, "user_revoked", tx).ConfigureAwait(false))
                {
                    throw Problem.Missing("Session not found.");
                }

                await audit.WriteAsync(
                        "session.revoked", "session", sessionId[..Math.Min(8, sessionId.Length)], new Dictionary<string, object?> { ["targetUserId"] = session.UserId },
                        cancellationToken: tx)
                    .ConfigureAwait(false);
                return new SessionRevoked(true);
            },
            ct);
    }
}
