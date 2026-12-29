using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Identity.Application;

/// <summary>The account-management routes of admin.ts (<c>/users</c>).</summary>
public sealed class Accounts(
    IIdentityStore store,
    IUserSessions sessions,
    IIdentityProvider provider,
    ISecretHasher secrets,
    ICurrentSession currentSession,
    IKeysetCursorCodec cursors,
    IRequestThrottle throttle,
    IOwnerStepUp stepUp,
    IRoleAssignments assignments,
    PermissionMode mode,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IApprovals approvals,
    IClock clock)
{
    private const string OwnersLock = "forge-active-owners";

    private static readonly string[] UserStatuses = ["active", "disabled"];

    public async Task<UserCreated> CreateAsync(JsonElement body, CancellationToken ct)
    {
        var actor = currentSession.Require();
        await throttle.HitAsync("admin-account-create", actor.UserId, 10, ThrottleScope.Global, ct).ConfigureAwait(false);
        Input.RequireObject(body);
        var email = Credentials.NormalizedEmail(Input.Get(body, "email"));
        var displayName = Input.RequiredString(Input.Get(body, "displayName"), "displayName");
        var role = Input.Choice(Input.Get(body, "role"), "role", Roles.All);
        if (actor.Role == Roles.Manager && Roles.Management.Contains(role))
        {
            throw Problem.Forbidden("Managers cannot create Owner or Manager accounts.");
        }

        var memberId = Input.Optional(Input.Get(body, "memberId"), "memberId", 64);
        var trainerId = Input.Optional(Input.Get(body, "trainerId"), "trainerId", 64);
        await stepUp.VerifyActorAsync(body, "user.create", ct).ConfigureAwait(false);
        var temporaryPassword = Credentials.TemporaryPassword(secrets);
        var branchIds = await SelectedBranchesAsync(actor, Input.Get(body, "branchIds"), allowDefault: true, ct).ConfigureAwait(false);
        if (mode.ManagesAssignments)
        {
            await assignments.NeedAssignAsync(role, branchIds, ct).ConfigureAwait(false);
        }

        await NeedNoApprovalAsync(role, ct).ConfigureAwait(false);
        await ValidateProfileLinkAsync(role, memberId, trainerId, branchIds, ct).ConfigureAwait(false);
        if (await store.EmailExistsAsync(email, ct).ConfigureAwait(false))
        {
            throw Problem.Conflict("A user with this email already exists.");
        }

        var operation = secrets.Sign($"create-account:{actor.UserId}:{email}");
        // Somebody invited who never finished joining can still be given a login here.
        var authUserId = await provider.ProvisionAsync(email, temporaryPassword, operation, Invitations.IdentityOf(secrets, email), keepPassword: false, ct)
            .ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var valid = await SelectedBranchesAsync(actor, branchIds, tx).ConfigureAwait(false);
                    await ValidateProfileLinkAsync(role, memberId, trainerId, valid, tx).ConfigureAwait(false);
                    await store.LockAsync($"account:{email}", tx).ConfigureAwait(false);
                    if (await store.EmailExistsAsync(email, tx).ConfigureAwait(false))
                    {
                        throw Problem.Conflict("A user with this email already exists.");
                    }

                    var userId = ForgeId.New("usr");
                    await store.InsertUserAsync(
                            new NewUser(userId, email, displayName, authUserId, role, true, ForgeId.New("sec"), memberId, trainerId, clock.GetCurrentInstant()), valid, tx)
                        .ConfigureAwait(false);
                    var changes = await assignments.AssignLikeAccountAsync(OrganizationOf(actor), userId, role, valid, actor.UserId, tx).ConfigureAwait(false);
                    await AuditElsewhereAsync(actor, userId, changes, tx).ConfigureAwait(false);
                    var expiresAt = await store.StartTemporaryPasswordAsync(userId, tx).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "user.created", "user", userId,
                            new Dictionary<string, object?> { ["targetUserId"] = userId, ["role"] = role, ["branches"] = string.Join(',', valid) },
                            cancellationToken: tx)
                        .ConfigureAwait(false);
                    return new UserCreated(new CreatedUser(userId, email, displayName, role, "active", true, 1, valid), temporaryPassword, Format(expiresAt));
                },
                ct)
            .ConfigureAwait(false);
    }

    public async Task<UserPage> ListAsync(QueryValues query, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        var actor = currentSession.Require();
        query.Allow("scope", "q", "limit", "cursor");
        var scopeAll = actor.Role == Roles.Owner && string.Equals(query.Get("scope"), "all", StringComparison.OrdinalIgnoreCase);
        var pattern = cursors.IlikePattern(query.Get("q"));
        var pageSize = Input.Limit(query.Get("limit"));
        var filter = cursors.FilterKey("users", scopeAll, pattern);
        var after = cursors.Decode<UserCursor>(query.Get("cursor"), filter);
        // An Owner's list used to hold everybody; with assignments in force it holds the branches whose accounts they may see.
        IReadOnlyList<string>? readable = !mode.ManagesAssignments ? null
            : scopeAll ? await assignments.BranchesWhereAsync("accounts.read", ct).ConfigureAwait(false) : [];
        var rows = await store.UsersAsync(scopeAll, actor.BranchId, readable, pattern, after, pageSize + 1, ct).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filter, row => new UserCursor(row.CreatedAt, row.Id));
        return new UserPage(page.Items, page.NextCursor);
    }

    public async Task<UserBranchesChanged> ChangeBranchesAsync(string userId, JsonElement body, string? ifMatch, CancellationToken ct)
    {
        var actor = currentSession.Require();
        Input.RequireObject(body);
        await stepUp.VerifyAsync(body, "user.branches", ct).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var branchIds = await SelectedBranchesAsync(actor, Input.Get(body, "branchIds"), allowDefault: false, tx).ConfigureAwait(false);
                    await store.LockAsync(OwnersLock, tx).ConfigureAwait(false);
                    var target = await AccountAsync(actor, userId, forUpdate: true, crossBranch: true, tx).ConfigureAwait(false);
                    EntityVersion.Match(ifMatch, target.Version);
                    if (mode.ManagesAssignments)
                    {
                        await PlacedByBranchAsync(actor, target, tx).ConfigureAwait(false);
                    }
                    else
                    {
                        await LastOwnerGuardAsync(actor, target, branchIds, tx).ConfigureAwait(false);
                    }

                    await ValidateProfileLinkAsync(target.Role, target.MemberId, target.TrainerId, branchIds, tx).ConfigureAwait(false);
                    await store.ReplaceBranchesAsync(target.Id, branchIds, tx).ConfigureAwait(false);
                    var changes = await assignments.AssignLikeAccountAsync(OrganizationOf(actor), target.Id, target.Role, branchIds, actor.UserId, tx)
                        .ConfigureAwait(false);
                    await AuditElsewhereAsync(actor, target.Id, changes, tx).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "user.branches_updated", "user", target.Id, new Dictionary<string, object?> { ["branches"] = string.Join(',', branchIds) },
                            cancellationToken: tx)
                        .ConfigureAwait(false);
                    return new UserBranchesChanged(target.Id, target.Version + 1, branchIds);
                },
                ct)
            .ConfigureAwait(false);
    }

    public async Task<UserUpdated> UpdateAsync(string userId, JsonElement body, string? ifMatch, CancellationToken ct)
    {
        var actor = currentSession.Require();
        Input.RequireObject(body);

        // A role decides what the account can do. Renaming and disabling stay quick (disabling is an emergency action).
        if (actor.Role == Roles.Owner && !Input.IsNullish(Input.Get(body, "role")))
        {
            await stepUp.VerifyAsync(body, "user.role_change", ct).ConfigureAwait(false);
        }

        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    await store.LockAsync(OwnersLock, tx).ConfigureAwait(false);
                    var target = await AccountAsync(actor, userId, forUpdate: true, crossBranch: false, tx).ConfigureAwait(false);
                    EntityVersion.Match(ifMatch, target.Version);
                    var displayName = Input.Optional(Input.Get(body, "displayName"), "displayName") ?? target.DisplayName;
                    var roleInput = Input.Get(body, "role");
                    var role = Input.IsNullish(roleInput) ? target.Role : Input.Choice(roleInput, "role", Roles.All);
                    if (!Input.IsNullish(roleInput) && (actor.UserId == target.Id || actor.Role != Roles.Owner))
                    {
                        throw Problem.Forbidden("Only Owners can change another user's role.");
                    }

                    if (mode.ManagesAssignments && role != target.Role)
                    {
                        var held = await assignments.LiveAsync(OrganizationOf(actor), target.Id, forUpdate: false, tx).ConfigureAwait(false);
                        await assignments.NeedAssignAsync(role, held.Select(a => a.BranchId), tx).ConfigureAwait(false);
                        await NeedNoApprovalAsync(role, tx).ConfigureAwait(false);
                    }

                    var statusInput = Input.Get(body, "status");
                    var statusGiven = !Input.IsNullish(statusInput);
                    var status = statusGiven ? Input.Choice(statusInput, "status", UserStatuses) : target.Status;
                    var disabling = statusGiven && status == "disabled";
                    if ((target.Role != role && target.Role == Roles.Owner) || disabling)
                    {
                        await LastOwnerGuardAsync(actor, target, [], tx).ConfigureAwait(false);
                    }

                    await store.UpdateProfileAsync(target.Id, displayName, role, ForgeId.New("sec"), status, statusGiven, tx).ConfigureAwait(false);
                    if (target.Role != role)
                    {
                        var branchIds = await store.UserBranchesAsync(target.Id, tx).ConfigureAwait(false);
                        var changes = await assignments.AssignLikeAccountAsync(OrganizationOf(actor), target.Id, role, branchIds, actor.UserId, tx)
                            .ConfigureAwait(false);
                        await AuditElsewhereAsync(actor, target.Id, changes, tx).ConfigureAwait(false);
                    }

                    if (target.Role != role || disabling)
                    {
                        await sessions.EndAllAsync(target.Id, disabling ? "account_disabled" : "role_changed", tx)
                            .ConfigureAwait(false);
                    }

                    if (!statusGiven || !Input.IsNullish(Input.Get(body, "displayName")) || !Input.IsNullish(roleInput))
                    {
                        await audit.WriteAsync(
                                "user.updated", "user", target.Id, new Dictionary<string, object?> { ["targetUserId"] = target.Id, ["role"] = role }, cancellationToken: tx)
                            .ConfigureAwait(false);
                    }

                    // WF-38/45: a trainer whose login is switched off can no longer be assigned members or classes, and the reverse.
                    if (statusGiven && role == Roles.Trainer && target.TrainerId is not null)
                    {
                        await store.SetTrainerStatusAsync(target.TrainerId, disabling ? "inactive" : "active", tx).ConfigureAwait(false);
                    }

                    if (statusGiven)
                    {
                        await audit.WriteAsync(
                                disabling ? "user.disabled" : "user.enabled", "user", target.Id, new Dictionary<string, object?> { ["targetUserId"] = target.Id },
                                cancellationToken: tx)
                            .ConfigureAwait(false);
                    }

                    return new UserUpdated(target.Id, displayName, role, status, target.Version + 1);
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary>Two-phase reset: mark pending, set the provider password, then confirm the same operation still holds.</summary>
    public async Task<UserPasswordReset> ResetPasswordAsync(string userId, JsonElement body, CancellationToken ct)
    {
        var actor = currentSession.Require();
        await throttle.HitAsync("admin-password-reset", actor.UserId, 10, ThrottleScope.Global, ct).ConfigureAwait(false);

        // The answer holds a working password for someone else's account.
        await stepUp.VerifyActorAsync(body, "user.password_reset", ct).ConfigureAwait(false);
        var operation = ForgeId.New("pw");
        var target = await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var locked = await AccountAsync(actor, userId, forUpdate: true, crossBranch: false, tx).ConfigureAwait(false);
                    if (locked.AuthUserId is null)
                    {
                        throw Problem.Invalid("The account has no linked Supabase identity.");
                    }

                    await store.BeginPasswordResetAsync(locked.Id, operation, tx).ConfigureAwait(false);
                    await sessions.EndAllAsync(locked.Id, "password_reset", tx).ConfigureAwait(false);
                    return locked;
                },
                ct)
            .ConfigureAwait(false);
        var temporaryPassword = Credentials.TemporaryPassword(secrets);
        if (await provider.SetPasswordAsync(target.AuthUserId!, temporaryPassword, operation, ct).ConfigureAwait(false) != ProviderOutcome.Ok)
        {
            throw Credentials.Unavailable("Password reset is pending. Retry from Accounts.");
        }

        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var pending = await AccountAsync(actor, userId, forUpdate: true, crossBranch: false, tx).ConfigureAwait(false);
                    if (pending.AuthUserId != target.AuthUserId)
                    {
                        throw Problem.Conflict("The linked identity changed. Retry from Accounts.");
                    }

                    if (!await store.PasswordResetPendingAsync(target.Id, operation, tx).ConfigureAwait(false))
                    {
                        throw Problem.Conflict("Another password reset superseded this request.");
                    }

                    await store.CompletePasswordResetAsync(target.Id, operation, tx).ConfigureAwait(false);
                    var expiresAt = await store.StartTemporaryPasswordAsync(target.Id, tx).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "user.password_reset", "user", target.Id, new Dictionary<string, object?> { ["targetUserId"] = target.Id }, cancellationToken: tx)
                        .ConfigureAwait(false);
                    return new UserPasswordReset(target.Id, temporaryPassword, Format(expiresAt), true);
                },
                ct)
            .ConfigureAwait(false);
    }

    private static string? Format(Instant? expiresAt) => expiresAt is { } at ? JsTimestamp.Format(at) : null;

    public async Task<UserSessions> SessionsAsync(string userId, CancellationToken ct)
    {
        var target = await AccountAsync(currentSession.Require(), userId, forUpdate: false, crossBranch: false, ct).ConfigureAwait(false);
        return new UserSessions(await store.SessionsAsync(target.Id, ct).ConfigureAwait(false));
    }

    public Task<SessionRevoked> RevokeSessionAsync(string userId, string sessionId, CancellationToken ct)
    {
        var actor = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async tx =>
            {
                var target = await AccountAsync(actor, userId, forUpdate: false, crossBranch: false, tx).ConfigureAwait(false);
                if (!await sessions.EndAsync(sessionId, target.Id, "owner_revoked", tx).ConfigureAwait(false))
                {
                    throw Problem.Missing("Session not found.");
                }

                await audit.WriteAsync(
                        "session.revoked", "session", sessionId[..Math.Min(8, sessionId.Length)],
                        new Dictionary<string, object?> { ["targetUserId"] = target.Id }, cancellationToken: tx)
                    .ConfigureAwait(false);
                return new SessionRevoked(true);
            },
            ct);
    }

    /// <summary><c>account()</c>: the branch-scoped target, with the Manager restrictions.</summary>
    private async Task<AccountRecord> AccountAsync(AuthenticatedSession actor, string userId, bool forUpdate, bool crossBranch, CancellationToken ct)
    {
        var target = await store.AccountAsync(userId, actor.BranchId, crossBranch && actor.Role == Roles.Owner, forUpdate, ct).ConfigureAwait(false)
            ?? throw Problem.Missing("User not found.");
        if (actor.Role == Roles.Manager)
        {
            if (Roles.Management.Contains(target.Role))
            {
                throw Problem.Forbidden("Managers cannot manage Owners or other Managers.");
            }

            if (await store.HasOtherBranchAsync(target.Id, actor.BranchId, ct).ConfigureAwait(false))
            {
                throw Problem.Forbidden("Only Owners can modify accounts assigned to multiple branches.");
            }
        }

        await assignments.NeedManageAsync(target.Id, ct).ConfigureAwait(false);
        return target;
    }

    /// <summary>This branch's log has the account's own entry; the other branches where somebody got or lost a role get theirs.</summary>
    private async Task AuditElsewhereAsync(AuthenticatedSession actor, string userId, IReadOnlyList<RoleChange> changes, CancellationToken ct)
    {
        if (!mode.ManagesAssignments)
        {
            return;
        }

        foreach (var (action, role, branchId) in changes.Where(change => change.BranchId is not null && change.BranchId != actor.BranchId))
        {
            var about = new Dictionary<string, object?> { ["targetUserId"] = userId, ["role"] = role, ["branchId"] = branchId };
            await audit.WriteAsync(action, "user", userId, about, AuditActor.At(actor, branchId), ct).ConfigureAwait(false);
        }
    }

    /// <summary>Until assignments decide, there is one organization.</summary>
    private static string OrganizationOf(AuthenticatedSession actor) => actor.Access.OrganizationId ?? IRoleAssignments.MainOrganization;

    /// <summary>Choosing branches is for people whose role is per branch, and never for oneself.</summary>
    private async Task PlacedByBranchAsync(AuthenticatedSession actor, AccountRecord target, CancellationToken ct)
    {
        if (target.Id == actor.UserId)
        {
            throw Problem.Forbidden("You cannot change your own access.");
        }

        var held = await assignments.LiveAsync(OrganizationOf(actor), target.Id, forUpdate: false, ct).ConfigureAwait(false);
        if (held.Any(a => a.BranchId is null))
        {
            throw Problem.Conflict("This person's role covers the whole organization. Change it in Roles & Assignments.");
        }
    }

    private async Task LastOwnerGuardAsync(AuthenticatedSession actor, AccountRecord target, IReadOnlyList<string> remaining, CancellationToken ct)
    {
        // Named once, the Organization Head stays until they hand the role over, whether or not roles are switched on.
        if (remaining.Count == 0 && await assignments.ReadyAsync(ct).ConfigureAwait(false))
        {
            await assignments.LastHeadGuardAsync(OrganizationOf(actor), target.Id, ct).ConfigureAwait(false);
        }

        if (mode.ManagesAssignments)
        {
            return;
        }

        if (target.Role != Roles.Owner || target.Status != "active")
        {
            return;
        }

        if (await store.WouldOrphanBranchAsync(target.Id, remaining, ct).ConfigureAwait(false))
        {
            throw Problem.Conflict("Every branch must retain an active Owner.", "last-owner");
        }
    }

    /// <summary><c>selectedBranches()</c> on request input.</summary>
    /// <summary>A new Owner who needs a second person is asked for in Roles &amp; assignments, where the request can wait.</summary>
    private async Task NeedNoApprovalAsync(string role, CancellationToken ct)
    {
        if (role == Roles.Owner && await approvals.OwnerNeedsApprovalAsync(role, ct).ConfigureAwait(false))
        {
            throw Problem.Conflict("A new Owner needs a second person. Ask for it in Settings, Roles & assignments.", "approval-required");
        }
    }

    private async Task<IReadOnlyList<string>> SelectedBranchesAsync(AuthenticatedSession actor, JsonElement? input, bool allowDefault, CancellationToken ct)
    {
        if (allowDefault && (Input.IsNullish(input) || input is { ValueKind: JsonValueKind.Array } empty && empty.GetArrayLength() == 0))
        {
            return [actor.BranchId];
        }

        if (input is not { ValueKind: JsonValueKind.Array } array || array.GetArrayLength() == 0 || array.GetArrayLength() > 100)
        {
            throw Problem.Invalid("Select at least one branch.");
        }

        var ids = array.EnumerateArray().Select(item => Input.RequiredString(item, "branchId", 64)).Distinct(StringComparer.Ordinal).ToList();
        return await SelectedBranchesAsync(actor, ids, ct).ConfigureAwait(false);
    }

    /// <summary><c>selectedBranches(context, branchIds, false)</c> on already-parsed ids.</summary>
    private async Task<IReadOnlyList<string>> SelectedBranchesAsync(AuthenticatedSession actor, IReadOnlyList<string> ids, CancellationToken ct)
    {
        if (actor.Role != Roles.Owner && ids.Any(value => value != actor.BranchId))
        {
            throw Problem.Forbidden("Only Owners can assign users to other branches.");
        }

        if (await store.ExistingBranchCountAsync(ids, ct).ConfigureAwait(false) != ids.Count)
        {
            throw Problem.Invalid("One or more selected branches do not exist.");
        }

        if (mode.ManagesAssignments)
        {
            foreach (var id in ids)
            {
                if (!await assignments.MayAtAsync(Permissions.AccountsManage, id, ct).ConfigureAwait(false))
                {
                    throw Problem.Forbidden();
                }
            }
        }

        return ids;
    }

    private async Task ValidateProfileLinkAsync(string role, string? memberId, string? trainerId, IReadOnlyList<string> branchIds, CancellationToken ct)
    {
        if (memberId is not null && (role != Roles.Member || !await store.LinkableMemberAsync(memberId, branchIds, ct).ConfigureAwait(false)))
        {
            throw Problem.Invalid("Linked member not found in an assigned branch.");
        }

        if (trainerId is not null && (role != Roles.Trainer || !await store.LinkableTrainerAsync(trainerId, branchIds, ct).ConfigureAwait(false)))
        {
            throw Problem.Invalid("Linked active trainer not found in an assigned branch.");
        }
    }
}
