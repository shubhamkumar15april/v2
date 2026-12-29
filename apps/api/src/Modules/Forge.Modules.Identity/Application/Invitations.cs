using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Identity.Application;

/// <summary>
/// Invitations to a role (features/invitations.ts): sent and withdrawn by somebody who may give it, and used once, within
/// seven days, by whoever holds the link: with their account's password, or for a new account with a code sent to the
/// invited address.
/// </summary>
public sealed partial class Invitations(
    IAccessStore store,
    IIdentityStore identities,
    IIdentityProvider provider,
    SignInSteps steps,
    IWebSession web,
    IBranchEmail emails,
    IRoleAssignments assignments,
    GivenRoles given,
    PermissionMode mode,
    EmailCodeSetting emailCodes,
    ISecretHasher secrets,
    ICurrentSession currentSession,
    IOwnerStepUp stepUp,
    IRequestThrottle throttle,
    IKeysetCursorCodec cursors,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IApprovals approvals,
    IClock clock)
{
    /// <summary>However many codes and invitations there are, an address is tried this often a day.</summary>
    private const int CodeChecksADay = 20;

    /// <summary>Marks the sign-in made for somebody who is invited. It belongs to the address, whichever invitation they use.</summary>
    internal static string IdentityOf(ISecretHasher secrets, string email) => secrets.Sign($"invitation:{email}");

    /// <summary><c>GET /invitations</c>.</summary>
    public async Task<InvitationPage> ListAsync(QueryValues query, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("status", "limit", "cursor");
        var status = Input.Choice(JsonSerializer.SerializeToElement(query.Get("status") ?? "all"), "status", ["all", "open"]);
        var reach = await given.OwnReachAsync(ct).ConfigureAwait(false);
        var pageSize = Input.Limit(query.Get("limit"));
        var filter = cursors.FilterKey("invitations", status);
        var after = cursors.Decode<AccessCursor>(query.Get("cursor"), filter);
        var readable = await given.ReadableBranchesAsync(reach, ct).ConfigureAwait(false);
        var rows = await store.InvitationsAsync(given.OrganizationId, readable, status == "open", after, pageSize + 1, ct).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filter, row => new AccessCursor(row.CreatedAt, row.Id));
        return new InvitationPage([.. page.Items.Select(row => Present(reach, row))], page.NextCursor);
    }

    /// <summary><c>POST /invitations</c>.</summary>
    public async Task<(InvitationCreated? Created, Approval? Waiting)> CreateAsync(JsonElement body, CancellationToken ct)
    {
        await given.NeedAssignmentsAsync(ct).ConfigureAwait(false);
        var session = currentSession.Require();
        await throttle.HitAsync("invite", session.UserId, 10, ThrottleScope.Global, ct).ConfigureAwait(false);
        Input.RequireObject(body);
        var email = Credentials.NormalizedEmail(Input.Get(body, "email"));
        var displayName = Input.RequiredString(Input.Get(body, "displayName"), "displayName");
        var role = Input.Choice(Input.Get(body, "role"), "role", [.. GivenRoles.Keys]);
        var branchId = await given.PlaceOfAsync(role, Input.Get(body, "branchId"), ct).ConfigureAwait(false);
        await assignments.NeedAssignAsync(role, [branchId], ct).ConfigureAwait(false);
        await stepUp.VerifyActorAsync(body, "invitation.create", ct).ConfigureAwait(false);
        var asked = new AskedInvitation(email, displayName, role, branchId);
        if (await approvals.OwnerNeedsApprovalAsync(role, ct).ConfigureAwait(false))
        {
            return (null, await unitOfWork.InTransactionAsync(
                    async tx =>
                    {
                        await NeedOpenAsync(asked, tx).ConfigureAwait(false);
                        return await approvals.AskAsync(
                                new NewApproval(ApprovalKinds.Owner, null, $"{GivenRoles.NameOf(role)}, by invitation", asked), tx)
                            .ConfigureAwait(false);
                    },
                    ct)
                .ConfigureAwait(false));
        }

        var (raw, invitation) = await unitOfWork.InTransactionAsync(tx => WriteInvitationAsync(asked, session.UserId, tx), ct).ConfigureAwait(false);
        return (await SendAsync(raw, invitation, session.DisplayName, ct).ConfigureAwait(false), null);
    }

    /// <summary>An approved invitation, in the name of the person who asked. The approver gets the link once, to pass on if it was not emailed.</summary>
    public async Task<Func<CancellationToken, Task<object?>>?> ApprovedAsync(JsonElement payload, string askedBy, CancellationToken ct)
    {
        var asked = payload.Deserialize<AskedInvitation>(JsonSerializerOptions.Web)!;
        await given.NeedAskerMayAsync(askedBy, asked.Role, asked.BranchId, ct).ConfigureAwait(false);
        var (raw, invitation) = await WriteInvitationAsync(asked, askedBy, ct).ConfigureAwait(false);
        return async after => await SendAsync(raw, invitation, invitation.CreatedByName, after).ConfigureAwait(false);
    }

    /// <summary>Refuses an address that has the role or an open invitation to it, and withdraws an expired one.</summary>
    private async Task NeedOpenAsync(AskedInvitation asked, CancellationToken ct)
    {
        var organization = given.OrganizationId;
        await store.LockAsync($"invitation:{organization}:{asked.Email}", ct).ConfigureAwait(false);
        if (await store.UserIdByEmailAsync(asked.Email, ct).ConfigureAwait(false) is { } holder
            && await store.HoldsRoleAsync(organization, holder, asked.Role, asked.BranchId, ct).ConfigureAwait(false))
        {
            throw Problem.Conflict("This person already has that role there.", "already-assigned");
        }

        if (await store.WaitingInvitationAsync(organization, asked.Email, asked.Role, asked.BranchId, ct).ConfigureAwait(false) is { } waiting)
        {
            if (!waiting.Expired)
            {
                throw Problem.Conflict("An invitation for this is already open. Withdraw it to send a new one.", "already-invited");
            }

            await store.WithdrawInvitationAsync(waiting.Id, ct).ConfigureAwait(false);
        }
    }

    /// <summary>Saves an invitation in the name of <paramref name="by"/>, whose right to give the role it keeps depending on.</summary>
    private async Task<(string Raw, InvitationView Invitation)> WriteInvitationAsync(AskedInvitation asked, string by, CancellationToken ct)
    {
        var (email, displayName, role, branchId) = asked;
        var raw = secrets.NewToken();
        var id = ForgeId.New("inv");
        await NeedOpenAsync(asked, ct).ConfigureAwait(false);
        await store.InsertInvitationAsync(new NewInvitation(id, given.OrganizationId, branchId, role, email, displayName, secrets.Hash(raw), by), ct)
            .ConfigureAwait(false);
        await audit.WriteAsync("invitation.created", "invitation", id, About(role, branchId), AuditActor.At(currentSession.Require(), branchId), ct)
            .ConfigureAwait(false);
        var row = await store.InvitationAsync(given.OrganizationId, id, forUpdate: false, ct).ConfigureAwait(false);
        return (raw, Present(await given.OwnReachAsync(ct).ConfigureAwait(false), row!));
    }

    private async Task<InvitationCreated> SendAsync(string raw, InvitationView invitation, string? invitedBy, CancellationToken ct)
    {
        var session = currentSession.Require();
        var emailed = await emails.SendNowAsync(
                invitation.BranchId ?? session.BranchId,
                invitation.Email,
                "staff_invitation",
                new Dictionary<string, object?>
                {
                    ["displayName"] = invitation.DisplayName,
                    ["organizationName"] = session.Access.OrganizationName ?? session.BranchName,
                    ["roleName"] = invitation.RoleName,
                    ["branchName"] = invitation.BranchName,
                    ["invitedBy"] = invitedBy ?? session.DisplayName,
                    ["expiresAt"] = invitation.ExpiresAt,
                    // After the #, so the secret is never sent to a server or kept in its logs.
                    ["link"] = $"{web.Origin}/invitation#{raw}",
                },
                ct)
            .ConfigureAwait(false);
        // The token leaves the server this once; the database keeps only its hash.
        return new InvitationCreated(invitation, raw, emailed);
    }

    /// <summary>An invitation as it was asked for, which may wait for a second person.</summary>
    private sealed record AskedInvitation(string Email, string DisplayName, string Role, string? BranchId);

    /// <summary><c>POST /invitations/{id}/revoke</c>.</summary>
    public async Task<AccessRevoked> WithdrawAsync(string id, CancellationToken ct)
    {
        await given.NeedAssignmentsAsync(ct).ConfigureAwait(false);
        var reach = await given.OwnReachAsync(ct).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var row = await store.InvitationAsync(given.OrganizationId, id, forUpdate: true, tx).ConfigureAwait(false);
                    if (row is null || (row.BranchId is not null && !reach("roles.read", row.BranchId)))
                    {
                        throw Problem.Missing("Invitation not found.");
                    }

                    await assignments.NeedAssignAsync(row.Role, [row.BranchId], tx).ConfigureAwait(false);
                    if (row.Status is not ("open" or "expired"))
                    {
                        throw Problem.Conflict("This invitation is no longer open.");
                    }

                    await store.WithdrawInvitationAsync(row.Id, tx).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "invitation.revoked", "invitation", row.Id, About(row.Role, row.BranchId), AuditActor.At(currentSession.Require(), row.BranchId), tx)
                        .ConfigureAwait(false);
                    return new AccessRevoked(true);
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary><c>POST /auth/invitations/lookup</c>.</summary>
    public async Task<InvitationLookup> LookUpAsync(JsonElement body, CancellationToken ct)
    {
        await throttle.HitAsync("invitation", string.Empty, 10, ThrottleScope.Ip, ct).ConfigureAwait(false);
        var sendCode = Input.Get(Input.RequireObject(body), "sendCode");
        if (!Input.IsNullish(sendCode) && sendCode?.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
        {
            throw Problem.Invalid("sendCode must be true or false.");
        }

        var row = await OpenAsync(Credentials.Text(body, "token"), forUpdate: false, ct).ConfigureAwait(false);
        if (sendCode?.ValueKind == JsonValueKind.True && row.UserId is null)
        {
            await SendJoinCodeAsync(row.Email.ToLowerInvariant(), ct).ConfigureAwait(false);
        }

        // Only the holder of the link learns whether there is an account, about the address it was made for: which password to ask for.
        return new InvitationLookup(
            row.OrganizationName, row.BranchName, row.Role, GivenRoles.NameOf(row.Role), row.Email, row.DisplayName, row.ExpiresAt, row.UserId is not null,
            emailCodes.On);
    }

    /// <summary><c>POST /auth/invitations/accept</c>.</summary>
    public async Task<InvitationAccepted> AcceptAsync(JsonElement body, CancellationToken ct)
    {
        await throttle.HitAsync("invitation", string.Empty, 10, ThrottleScope.Ip, ct).ConfigureAwait(false);
        var token = Credentials.Text(Input.RequireObject(body), "token");
        var invitation = await OpenAsync(token, forUpdate: false, ct).ConfigureAwait(false);
        var email = invitation.Email.ToLowerInvariant();
        await throttle.HitAsync("invitation-accept", invitation.Id, 10, ThrottleScope.Global, ct).ConfigureAwait(false);
        string? authUserId = null;
        var displayName = invitation.DisplayName;
        if (invitation.UserId is { } existing)
        {
            await ConfirmAccountAsync(existing, email, Credentials.Text(body, "password"), ct).ConfigureAwait(false);
        }
        else
        {
            NeedJoinCodes();
            // Everything else first, so that a password that is too short does not cost a new email.
            if (Input.Get(body, "displayName") is { ValueKind: not JsonValueKind.Null } own)
            {
                displayName = Input.RequiredString(own, "displayName");
            }

            var password = PasswordPolicy.Validate(Credentials.Text(body, "password"), email, displayName);
            authUserId = await ProveAddressAsync(email, EmailCodes.CodeOf(body), password, ct).ConfigureAwait(false);
        }

        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    await store.LockAsync("forge-active-owners", tx).ConfigureAwait(false);
                    await store.LockAsync($"account:{email}", tx).ConfigureAwait(false);
                    var current = await OpenAsync(token, forUpdate: true, tx).ConfigureAwait(false);
                    if (current.UserId != invitation.UserId)
                    {
                        throw Problem.Conflict("This invitation changed. Open the link again.");
                    }

                    var userId = current.UserId ?? ForgeId.New("usr");
                    var legacy = PermissionCatalogue.Role(current.Role)!.Legacy;
                    if (current.UserId is null)
                    {
                        await identities.InsertUserAsync(
                                new NewUser(userId, email, displayName, authUserId, legacy, false, ForgeId.New("sec"), null, null, clock.GetCurrentInstant()), [], tx)
                            .ConfigureAwait(false);
                        await identities.ProveEmailAsync(userId, again: true, tx).ConfigureAwait(false);
                    }

                    await given.GiveAsync(current.OrganizationId, userId, current.Role, current.BranchId, current.CreatedBy, tx).ConfigureAwait(false);
                    await store.AcceptInvitationAsync(current.Id, userId, tx).ConfigureAwait(false);
                    if (await store.PlaceOfAsync(userId, current.OrganizationId, current.BranchId, tx).ConfigureAwait(false) is { } place)
                    {
                        var about = About(current.Role, current.BranchId);
                        about["newAccount"] = current.UserId is null;
                        await audit.WriteAsync("invitation.accepted", "invitation", current.Id, about, new AuditActor(userId, legacy, place), tx)
                            .ConfigureAwait(false);
                    }

                    return new InvitationAccepted(true, email);
                },
                ct)
            .ConfigureAwait(false);
    }

    private static Dictionary<string, object?> About(string role, string? branchId) => new() { ["role"] = role, ["branchId"] = branchId };

    private static ForgeProblemException Closed() =>
        new(404, "invitation-invalid", "This invitation is no longer valid. Ask for a new one.");

    private static ForgeProblemException WrongPassword() =>
        new(401, ProblemCodes.InvalidCredentials, "That is not the password of this account.");

    private InvitationView Present(Reach reach, InvitationRow row) => new(
        row.Id, row.Email, row.DisplayName, row.Role, GivenRoles.NameOf(row.Role), row.BranchId, row.BranchName, row.Status, row.CreatedAt, row.ExpiresAt,
        row.CreatedByName, mode.ManagesAssignments && row.Status == "open" && reach($"roles.assign_{row.Role}", row.BranchId));

    /// <summary>One answer for every link that does not work: unknown, used, withdrawn, expired, or from somebody who left.</summary>
    private async Task<OpenInvitation> OpenAsync(string? token, bool forUpdate, CancellationToken ct)
    {
        if (token is null || !TokenPattern().IsMatch(token) || !mode.ManagesAssignments || !await assignments.ReadyAsync(ct).ConfigureAwait(false))
        {
            throw Closed();
        }

        var row = await store.OpenInvitationAsync(secrets.Hash(token), forUpdate, ct).ConfigureAwait(false);
        if (row?.InviterRole is null)
        {
            throw Closed();
        }

        // It is worth what its sender may still give.
        var reach = await assignments.ReachOfAsync(row.OrganizationId, row.CreatedBy, row.InviterRole, ct).ConfigureAwait(false);
        return reach($"roles.assign_{row.Role}", row.BranchId) ? row : throw Closed();
    }

    /// <summary>Without email codes nobody new can show that an address is theirs, so only people who have an account can join.</summary>
    private void NeedJoinCodes()
    {
        if (!emailCodes.On)
        {
            throw new ForgeProblemException(
                503, "email-codes-off", "New people cannot join by invitation, because email codes are not set up. Ask for a login instead.");
        }
    }

    /// <summary>
    /// The code goes to the invited address, never to the person who holds the link. The provider sends one only to a sign-in
    /// it knows, so this makes one that nobody can use yet: nobody has its password, and Forge has no account for it.
    /// </summary>
    private async Task SendJoinCodeAsync(string email, CancellationToken ct)
    {
        NeedJoinCodes();
        await throttle.HitAsync("code-invitation", email, 3, ThrottleScope.Global, ct).ConfigureAwait(false);
        await provider.ProvisionAsync(email, secrets.NewToken(), IdentityOf(secrets, email), orOf: null, keepPassword: true, ct).ConfigureAwait(false);
        await EmailCodes.SendProofAsync(provider, email, ct).ConfigureAwait(false);
    }

    /// <summary>Checks the emailed code, and only then gives the new sign-in the password its owner chose.</summary>
    private async Task<string> ProveAddressAsync(string email, string code, string password, CancellationToken ct)
    {
        await throttle.HitAsync("code-check-invitation", email, 5, ThrottleScope.Global, ct).ConfigureAwait(false);
        if (await throttle.AttemptsTodayAsync("code-check-invitation", email, ct).ConfigureAwait(false) > CodeChecksADay)
        {
            throw new ForgeProblemException(
                429, ProblemCodes.RateLimitExceeded, "Too many codes were tried for this address. Try again tomorrow.");
        }

        var check = await provider.CheckCodeAsync(email, code, EmailCodeUse.SignIn, ct).ConfigureAwait(false);
        switch (check.Outcome)
        {
            case ProviderOutcome.RateLimited:
                throw new ForgeProblemException(429, ProblemCodes.RateLimitExceeded, "Try again shortly.");
            case ProviderOutcome.Unavailable:
                throw Credentials.Unavailable();
        }

        var authUserId = await provider.UnclaimedAsync(email, IdentityOf(secrets, email), ct).ConfigureAwait(false);
        if (check.Outcome != ProviderOutcome.Ok || authUserId is null || !string.Equals(check.AuthUserId, authUserId, StringComparison.OrdinalIgnoreCase))
        {
            throw EmailCodes.BadCode();
        }

        // The code also opened a session at the provider, which nobody needs.
        await provider.EndSessionAsync(check.AccessToken!, everywhere: false, ct).ConfigureAwait(false);
        return await provider.SetPasswordAsync(authUserId, password, passwordChange: null, ct).ConfigureAwait(false) switch
        {
            ProviderOutcome.Ok => authUserId,
            ProviderOutcome.Rejected => throw Problem.Invalid("Supabase rejected the email or password."),
            _ => throw Credentials.Unavailable(),
        };
    }

    /// <summary>Somebody who has an account already joins with its password, which counts wrong answers like a sign-in does.</summary>
    private async Task ConfirmAccountAsync(string userId, string email, string? password, CancellationToken ct)
    {
        if (password is not { Length: > 0 and <= 256 })
        {
            throw Problem.Invalid("Enter a valid password.");
        }

        var expected = await store.ConfirmableAccountAsync(userId, ct).ConfigureAwait(false) ?? throw WrongPassword();
        var (outcome, authUserId) = await provider.CheckPasswordAsync(email, password, ct).ConfigureAwait(false);
        if (outcome is not (ProviderOutcome.Ok or ProviderOutcome.Rejected))
        {
            throw Credentials.Unavailable();
        }

        if (outcome != ProviderOutcome.Ok || !string.Equals(authUserId, expected, StringComparison.OrdinalIgnoreCase))
        {
            await steps.RecordFailedLoginAsync(userId, "password", ct).ConfigureAwait(false);
            throw WrongPassword();
        }
    }

    [GeneratedRegex(@"^[A-Za-z0-9_-]{43}\z")]
    private static partial Regex TokenPattern();
}
