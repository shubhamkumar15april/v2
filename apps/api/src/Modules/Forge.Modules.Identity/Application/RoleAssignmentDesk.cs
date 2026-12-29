using System.Globalization;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Identity.Application;

/// <summary>What the organization, its roles and its invitations have in common (features/organization.ts).</summary>
public sealed class GivenRoles(IAccessStore store, IRoleAssignments assignments, ICurrentSession currentSession, PermissionMode mode)
{
    /// <summary>Roles given here. Trainers and members sign in as a trainer or member record, so Accounts creates those logins.</summary>
    public static readonly IReadOnlyList<string> Keys = ["org_head", "owner", "manager", "reception"];

    public string OrganizationId => currentSession.Require().Access.OrganizationId ?? throw Problem.Missing();

    /// <summary>Roles stay as they are until the first Organization Head is named.</summary>
    public async Task<bool> RolesReadyAsync(CancellationToken ct) =>
        mode.ManagesAssignments && await assignments.HasHeadAsync(OrganizationId, ct).ConfigureAwait(false);

    /// <summary>Until accounts follow assignments, a change here would be undone by the next change in Accounts.</summary>
    public async Task NeedAssignmentsAsync(CancellationToken ct)
    {
        if (!mode.ManagesAssignments)
        {
            throw Problem.Conflict("Roles and assignments are not switched on yet.", "assignments-off");
        }

        if (!await RolesReadyAsync(ct).ConfigureAwait(false))
        {
            throw Problem.Conflict("Name the first Organization Head before changing roles.", "organization-head-missing");
        }
    }

    public static bool GivenIn(string role, string scope) => PermissionCatalogue.Role(role)!.Scopes.Contains(scope, StringComparer.Ordinal);

    public static string NameOf(string role) => PermissionCatalogue.Role(role)?.Name ?? role;

    /// <summary>The place a role is for: a branch of this organization, or all of it (null).</summary>
    public async Task<string?> PlaceOfAsync(string role, JsonElement? raw, CancellationToken ct)
    {
        var branchId = Input.Optional(raw, "branchId", 64);
        if (branchId is null)
        {
            return GivenIn(role, "organization") ? null : throw Problem.Invalid($"Choose the branch this {NameOf(role)} works in.");
        }

        if (!GivenIn(role, "branch"))
        {
            throw Problem.Invalid($"The {NameOf(role)} role is for the whole organization.");
        }

        var branches = await store.BranchesAsync(OrganizationId, ct).ConfigureAwait(false);
        return branches.Any(b => b.Id == branchId) ? branchId : throw Problem.Missing("Branch not found.");
    }

    /// <summary>What the signed-in person may do in each place.</summary>
    public Task<Reach> OwnReachAsync(CancellationToken ct)
    {
        var session = currentSession.Require();
        return assignments.ReachOfAsync(session.Access.OrganizationId ?? string.Empty, session.UserId, session.Role, ct);
    }

    /// <summary>The branches whose people the signed-in person may see.</summary>
    public async Task<IReadOnlyList<string>> ReadableBranchesAsync(Reach reach, CancellationToken ct) =>
        [.. (await store.BranchesAsync(OrganizationId, ct).ConfigureAwait(false)).Select(b => b.Id).Where(id => reach("roles.read", id))];

    /// <summary>Refuses what somebody asked for once they may no longer give that role, or have left.</summary>
    public async Task NeedAskerMayAsync(string askerId, string role, string? branchId, CancellationToken ct)
    {
        var asker = await store.ActiveRoleAsync(askerId, ct).ConfigureAwait(false);
        var reach = asker is null ? null : await assignments.ReachOfAsync(OrganizationId, askerId, asker, ct).ConfigureAwait(false);
        if (reach?.Invoke($"roles.assign_{role}", branchId) != true)
        {
            throw Problem.Conflict("The person who asked may no longer give this role. Decline it.", "approval-outdated");
        }
    }

    /// <summary>An invitation or an acceptance gives a role in the same way as <c>POST /role-assignments</c>.</summary>
    public async Task GiveAsync(string organizationId, string userId, string role, string? branchId, string by, CancellationToken ct)
    {
        await assignments.JoinAsync(organizationId, userId, ct).ConfigureAwait(false);
        if (!await store.HoldsRoleAsync(organizationId, userId, role, branchId, ct).ConfigureAwait(false))
        {
            await assignments.AddAsync(organizationId, userId, role, branchId, by, ct).ConfigureAwait(false);
        }

        await assignments.AccountLikeAssignmentsAsync(userId, ct).ConfigureAwait(false);
    }
}

/// <summary>Settings, Organization, Roles &amp; Assignments: who holds which role where (features/organization.ts).</summary>
public sealed class RoleAssignmentDesk(
    IAccessStore store,
    IRoleAssignments assignments,
    GivenRoles given,
    EmailCodeSetting emailCodes,
    PermissionMode mode,
    ICurrentSession currentSession,
    IOwnerStepUp stepUp,
    IRequestThrottle throttle,
    IKeysetCursorCodec cursors,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IApprovals approvals,
    IClock clock)
{
    /// <summary>An assignment nobody has looked at for this long is due for a review.</summary>
    private const int ReviewDays = 90;

    private const string OwnersLock = "forge-active-owners";

    /// <summary><c>GET /organization</c>.</summary>
    public async Task<OrganizationView> ReadAsync(QueryValues query, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var row = await store.OrganizationAsync(given.OrganizationId, forUpdate: false, ct).ConfigureAwait(false)
            ?? throw Problem.Missing("Organization not found.");
        var reach = await given.OwnReachAsync(ct).ConfigureAwait(false);
        var branches = await store.BranchesAsync(row.Id, ct).ConfigureAwait(false);
        // What the signed-in person may give, and where. The server decides again on every change.
        var assignable = GivenRoles.Keys
            .Select(role => new AssignableRole(
                role,
                GivenRoles.NameOf(role),
                GivenRoles.GivenIn(role, "organization") && reach(AssignPermission(role), null),
                GivenRoles.GivenIn(role, "branch") ? [.. branches.Select(b => b.Id).Where(id => reach(AssignPermission(role), id))] : []))
            .Where(role => role.Everywhere || role.BranchIds.Count > 0);
        return new OrganizationView(
            row.Id, row.Name, row.Version, reach("organization.manage", null), await given.RolesReadyAsync(ct).ConfigureAwait(false), emailCodes.On,
            [.. branches.Where(b => reach("roles.read", b.Id))], [.. assignable], row.RequireTwoStep, row.ApproveNewOwners, row.Limits,
            // Every limit needs an amount in each of these.
            [.. branches.Select(b => b.Currency).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal)],
            await store.WithoutTwoStepAsync(row.Id, SessionAccess.TwoStepRoles, ct).ConfigureAwait(false));
    }

    /// <summary>
    /// <c>PATCH /organization</c>: the name, and the safety rules, which take the Head's own password: a rule is only as strong
    /// as what turns it off.
    /// </summary>
    public async Task<OrganizationChanged> ChangeAsync(JsonElement body, string? ifMatch, CancellationToken ct)
    {
        await given.NeedAssignmentsAsync(ct).ConfigureAwait(false);
        Input.RequireObject(body);
        var id = given.OrganizationId;
        if (!await assignments.MayAtAsync("organization.manage", null, ct).ConfigureAwait(false))
        {
            throw Problem.Forbidden();
        }

        var before = await store.OrganizationAsync(id, forUpdate: false, ct).ConfigureAwait(false) ?? throw Problem.Missing("Organization not found.");
        var next = before;
        if (Input.Get(body, "name") is { } name)
        {
            next = next with { Name = Input.RequiredString(name, "name") };
        }

        // The whole list at once: a kind that is left out has no limit any more.
        if (Input.Get(body, "limits") is { } limits)
        {
            next = next with { Limits = LimitsOf(limits) };
        }

        next = next with
        {
            RequireTwoStep = Rule(body, "requireTwoStep", before.RequireTwoStep),
            ApproveNewOwners = Rule(body, "approveNewOwners", before.ApproveNewOwners),
        };

        EntityVersion.Match(ifMatch, before.Version);
        List<(string Rule, object? From, object? To)> rules = [];
        if (next.RequireTwoStep != before.RequireTwoStep)
        {
            rules.Add(("requireTwoStep", before.RequireTwoStep, next.RequireTwoStep));
        }

        if (next.ApproveNewOwners != before.ApproveNewOwners)
        {
            rules.Add(("approveNewOwners", before.ApproveNewOwners, next.ApproveNewOwners));
        }

        var newLimits = LimitText(next.Limits) != LimitText(before.Limits);
        if (newLimits)
        {
            rules.Add(("limits", LimitText(before.Limits), LimitText(next.Limits)));
        }

        if (next.RequireTwoStep && !before.RequireTwoStep && !currentSession.Require().MfaEnabled)
        {
            throw Problem.Conflict("Set up two-step sign-in on your own account first.", "two-step-first");
        }

        if (next.ApproveNewOwners && !before.ApproveNewOwners && await store.OwnerApproversAsync(id, ct).ConfigureAwait(false) < 2)
        {
            throw Problem.Conflict(
                "Nobody could approve yet. First give somebody else the Owner role for the whole organization.", "no-second-person");
        }

        if (rules.Count > 0)
        {
            await stepUp.VerifyActorAsync(body, "organization.safety", ct).ConfigureAwait(false);
        }

        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var row = await store.OrganizationAsync(id, forUpdate: true, tx).ConfigureAwait(false) ?? throw Problem.Missing("Organization not found.");
                    // Every change moves the version on, so what was read above still holds.
                    EntityVersion.Match(ifMatch, row.Version);
                    await store.ChangeOrganizationAsync(next, tx).ConfigureAwait(false);
                    if (newLimits)
                    {
                        await store.ChangeLimitsAsync(id, next.Limits, tx).ConfigureAwait(false);
                    }

                    if (next.Name != before.Name)
                    {
                        await audit.WriteAsync(
                                "organization.renamed", "organization", id, new Dictionary<string, object?> { ["from"] = before.Name, ["to"] = next.Name },
                                cancellationToken: tx)
                            .ConfigureAwait(false);
                    }

                    foreach (var (rule, from, to) in rules)
                    {
                        await audit.WriteAsync(
                                "organization.rule_changed", "organization", id, new Dictionary<string, object?> { ["rule"] = rule, ["from"] = from, ["to"] = to },
                                cancellationToken: tx)
                            .ConfigureAwait(false);
                    }

                    return new OrganizationChanged(id, next.Name, next.RequireTwoStep, next.ApproveNewOwners, next.Limits, row.Version + 1);
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary><c>GET /role-assignments</c>.</summary>
    public async Task<AssignmentPage> ListAsync(QueryValues query, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("q", "role", "branchId", "review", "limit", "cursor");
        var reach = await given.OwnReachAsync(ct).ConfigureAwait(false);
        var pattern = cursors.IlikePattern(query.Get("q"));
        var role = query.Get("role") is { Length: > 0 } r ? r : null;
        var branchId = query.Get("branchId") is { Length: > 0 } b ? b : null;
        var reviewDue = Input.Choice(JsonSerializer.SerializeToElement(query.Get("review") ?? "all"), "review", ["all", "due"]) == "due";
        var pageSize = Input.Limit(query.Get("limit"));
        var filter = cursors.FilterKey("role-assignments", pattern, role, branchId, reviewDue);
        var after = cursors.Decode<AccessCursor>(query.Get("cursor"), filter);
        var readable = await given.ReadableBranchesAsync(reach, ct).ConfigureAwait(false);
        var rows = await store.AssignmentsAsync(
                given.OrganizationId, readable, pattern, role, branchId, reviewDue ? ReviewDays : null, after, pageSize + 1, ct)
            .ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filter, row => new AccessCursor(row.CreatedAt, row.Id));
        return new AssignmentPage([.. page.Items.Select(row => Present(reach, row))], page.NextCursor);
    }

    /// <summary><c>POST /role-assignments</c>. A new Owner or Head waits for a second person when the organization wants one.</summary>
    public async Task<(AssignmentView? Assigned, Approval? Waiting)> AssignAsync(JsonElement body, CancellationToken ct)
    {
        await given.NeedAssignmentsAsync(ct).ConfigureAwait(false);
        var session = currentSession.Require();
        await throttle.HitAsync("role-assign", session.UserId, 10, ThrottleScope.Global, ct).ConfigureAwait(false);
        Input.RequireObject(body);
        var userId = Input.Identifier(Input.Get(body, "userId"), "userId");
        var role = Input.Choice(Input.Get(body, "role"), "role", [.. GivenRoles.Keys]);
        var branchId = await given.PlaceOfAsync(role, Input.Get(body, "branchId"), ct).ConfigureAwait(false);
        var handOverInput = Input.Get(body, "handOver");
        var handOver = handOverInput?.ValueKind == JsonValueKind.True;
        if (!handOver && !Input.IsNullish(handOverInput) && handOverInput?.ValueKind != JsonValueKind.False)
        {
            throw Problem.Invalid("handOver must be true or false.");
        }

        if (handOver && role != "org_head")
        {
            throw Problem.Invalid("Only the Organization Head role is handed over.");
        }

        var until = UntilOf(role, Input.Get(body, "lastDay"));
        if (userId == session.UserId)
        {
            throw Problem.Forbidden("You cannot change your own access.");
        }

        await assignments.NeedAssignAsync(role, [branchId], ct).ConfigureAwait(false);
        await stepUp.VerifyActorAsync(body, "role.assign", ct).ConfigureAwait(false);
        var asked = new AskedRole(userId, role, branchId, until?.Day, handOver);
        return await unitOfWork.InTransactionAsync<(AssignmentView? Assigned, Approval? Waiting)>(
                async tx =>
                {
                    await store.LockAsync(OwnersLock, tx).ConfigureAwait(false);
                    // Again under the lock: the right to give this role may have ended meanwhile.
                    await assignments.NeedAssignAsync(role, [branchId], tx).ConfigureAwait(false);
                    if (!await approvals.OwnerNeedsApprovalAsync(role, tx).ConfigureAwait(false))
                    {
                        var id = await WriteRoleAsync(asked, session.UserId, tx).ConfigureAwait(false);
                        return (await OneAsync(given.OrganizationId, id, tx).ConfigureAwait(false), null);
                    }

                    await NeedGivableAsync(asked, tx).ConfigureAwait(false);
                    var about = handOver ? "Organization Head, handed over" : GivenRoles.NameOf(role);
                    return (null, await approvals.AskAsync(new NewApproval(ApprovalKinds.Owner, null, about, asked, userId), tx).ConfigureAwait(false));
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary>An approved role, given in the name of the person who asked.</summary>
    public async Task<Func<CancellationToken, Task<object?>>?> ApprovedAsync(JsonElement payload, string askedBy, CancellationToken ct)
    {
        var asked = payload.Deserialize<AskedRole>(JsonSerializerOptions.Web)!;
        await store.LockAsync(OwnersLock, ct).ConfigureAwait(false);
        await given.NeedAskerMayAsync(askedBy, asked.Role, asked.BranchId, ct).ConfigureAwait(false);
        await WriteRoleAsync(asked, askedBy, ct).ConfigureAwait(false);
        return null;
    }

    /// <summary>Refuses a person who is not (or no longer) here, or has the role already. Locks their account.</summary>
    private async Task NeedGivableAsync(AskedRole asked, CancellationToken ct)
    {
        if (!await store.LockPersonAsync(given.OrganizationId, asked.UserId, ct).ConfigureAwait(false))
        {
            throw Problem.Missing("Account not found.");
        }

        if (await store.HoldsRoleAsync(given.OrganizationId, asked.UserId, asked.Role, asked.BranchId, ct).ConfigureAwait(false))
        {
            throw Problem.Conflict("This person already has that role there.", "already-assigned");
        }
    }

    /// <summary>Gives the role in the name of <paramref name="by"/>, who is the signed-in person unless somebody else approved it.</summary>
    private async Task<string> WriteRoleAsync(AskedRole asked, string by, CancellationToken ct)
    {
        await NeedGivableAsync(asked, ct).ConfigureAwait(false);
        var until = asked.LastDay is null ? null : UntilOf(asked.Role, JsonSerializer.SerializeToElement(asked.LastDay));
        var id = await assignments.AddAsync(given.OrganizationId, asked.UserId, asked.Role, asked.BranchId, by, ct).ConfigureAwait(false);
        if (until is not null)
        {
            await store.LimitAssignmentAsync(id, until, ct).ConfigureAwait(false);
        }

        await assignments.AccountLikeAssignmentsAsync(asked.UserId, ct).ConfigureAwait(false);
        if (asked.HandOver)
        {
            await StepDownAsync(given.OrganizationId, by, ct).ConfigureAwait(false);
        }

        var about = About(asked.UserId, asked.Role, asked.BranchId);
        about["handOver"] = asked.HandOver;
        if (until is not null)
        {
            about["lastDay"] = until.Day;
        }

        await audit.WriteAsync("role.assigned", "user", asked.UserId, about, AuditActor.At(currentSession.Require(), asked.BranchId), ct).ConfigureAwait(false);
        return id;
    }

    /// <summary>
    /// <c>PATCH /role-assignments/{id}</c>: <c>permissions</c>, <c>lastDay</c> (null: no end), or <c>reviewed: true</c>, which says
    /// that somebody looked at it and the person should keep the role.
    /// </summary>
    public async Task<AssignmentView> ChangeAsync(string id, JsonElement body, string? ifMatch, CancellationToken ct)
    {
        await given.NeedAssignmentsAsync(ct).ConfigureAwait(false);
        Input.RequireObject(body);
        if (Input.Get(body, "permissions") is not null)
        {
            return await ChangePermissionsAsync(id, body, ifMatch, ct).ConfigureAwait(false);
        }

        var reviewed = Input.Get(body, "reviewed");
        if (reviewed is not null && reviewed?.ValueKind != JsonValueKind.True)
        {
            throw Problem.Invalid("reviewed must be true.");
        }

        var lastDay = Input.Get(body, "lastDay");
        if (lastDay is null && reviewed is null)
        {
            throw Problem.Invalid("Choose at least one permission to change.");
        }

        if (lastDay is not null)
        {
            await stepUp.VerifyActorAsync(body, "role.last_day", ct).ConfigureAwait(false);
        }

        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var (row, _) = await LockAsync(id, tx).ConfigureAwait(false);
                    EntityVersion.Match(ifMatch, row.Version);
                    var until = UntilOf(row.Role, lastDay);
                    var about = About(row.UserId, row.Role, row.BranchId);
                    if (lastDay is not null)
                    {
                        await store.LimitAssignmentAsync(row.Id, until, tx).ConfigureAwait(false);
                        about["lastDay"] = until?.Day;
                    }

                    // A new last day is a decision about the role as well.
                    await store.MarkReviewedAsync(row.Id, currentSession.Require().UserId, tx).ConfigureAwait(false);
                    await audit.WriteAsync(
                            lastDay is null ? "role.reviewed" : "role.last_day_changed", "user", row.UserId, about,
                            AuditActor.At(currentSession.Require(), row.BranchId), tx)
                        .ConfigureAwait(false);
                    return await OneAsync(given.OrganizationId, row.Id, tx).ConfigureAwait(false);
                },
                ct)
            .ConfigureAwait(false);
    }

    private async Task<AssignmentView> ChangePermissionsAsync(string id, JsonElement body, string? ifMatch, CancellationToken ct)
    {
        var wanted = new Dictionary<string, bool?>(StringComparer.Ordinal);
        foreach (var property in Input.RequireObject(Input.Get(body, "permissions") ?? default).EnumerateObject())
        {
            if (PermissionCatalogue.Permission(property.Name) is null)
            {
                throw Problem.Invalid("Unknown permission.");
            }

            wanted[property.Name] = property.Value.ValueKind switch
            {
                JsonValueKind.Null => null,
                JsonValueKind.True => true,
                JsonValueKind.False => false,
                _ => throw Problem.Invalid("permissions must be true, false or null."),
            };
        }

        if (wanted.Count is 0 or > 100)
        {
            throw Problem.Invalid("Choose at least one permission to change.");
        }

        await stepUp.VerifyActorAsync(body, "role.permissions", ct).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var (row, reach) = await LockAsync(id, tx).ConfigureAwait(false);
                    if (!reach("roles.permissions", row.BranchId))
                    {
                        throw Problem.Forbidden("You cannot change what this role allows here.");
                    }

                    EntityVersion.Match(ifMatch, row.Version);
                    var changes = new Dictionary<string, bool?>(StringComparer.Ordinal);
                    foreach (var (key, value) in wanted)
                    {
                        var permission = PermissionCatalogue.Permission(key)!;
                        var on = permission.On.Contains(row.Role, StringComparer.Ordinal);
                        if (!on && !permission.Off.Contains(row.Role, StringComparer.Ordinal))
                        {
                            throw Problem.Invalid($"The {GivenRoles.NameOf(row.Role)} role does not let this permission be changed.");
                        }

                        // Nobody hands on what they do not have there themselves, not by restoring the role's own setting either.
                        if ((value ?? on) && !reach(key, row.BranchId))
                        {
                            throw Problem.Forbidden("You cannot give a permission you do not have.");
                        }

                        changes[key] = value == on ? null : value;
                    }

                    await store.ChangePermissionsAsync(row.Id, changes, tx).ConfigureAwait(false);
                    var about = About(row.UserId, row.Role, row.BranchId);
                    about["permissions"] = wanted;
                    await audit.WriteAsync(
                            "role.permissions_changed", "user", row.UserId, about, AuditActor.At(currentSession.Require(), row.BranchId), tx)
                        .ConfigureAwait(false);
                    return await OneAsync(given.OrganizationId, row.Id, tx).ConfigureAwait(false);
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary><c>POST /role-assignments/{id}/revoke</c>.</summary>
    public async Task<AccessRevoked> EndAsync(string id, JsonElement body, CancellationToken ct)
    {
        await given.NeedAssignmentsAsync(ct).ConfigureAwait(false);
        await stepUp.VerifyActorAsync(body, "role.revoke", ct).ConfigureAwait(false);
        var session = currentSession.Require();
        return await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    await store.LockAsync(OwnersLock, tx).ConfigureAwait(false);
                    var (row, _) = await LockAsync(id, tx).ConfigureAwait(false);
                    if (row.Role == "org_head")
                    {
                        await assignments.LastHeadGuardAsync(given.OrganizationId, row.UserId, tx).ConfigureAwait(false);
                    }

                    await assignments.EndAsync([row.Id], session.UserId, tx).ConfigureAwait(false);
                    await assignments.AccountLikeAssignmentsAsync(row.UserId, tx).ConfigureAwait(false);
                    // The last role gone, the person has left the organization.
                    await store.CloseAccessAsync(given.OrganizationId, row.UserId, tx).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "role.revoked", "user", row.UserId, About(row.UserId, row.Role, row.BranchId), AuditActor.At(session, row.BranchId), tx)
                        .ConfigureAwait(false);
                    return new AccessRevoked(true);
                },
                ct)
            .ConfigureAwait(false);
    }

    /// <summary>The Head who handed the role over stays on as an Owner. The only change to one's own access, and only ever down.</summary>
    private async Task StepDownAsync(string organizationId, string userId, CancellationToken ct)
    {
        var held = await assignments.LiveAsync(organizationId, userId, forUpdate: true, ct).ConfigureAwait(false);
        await assignments.EndAsync([.. held.Where(have => have.Role == "org_head").Select(have => have.Id)], userId, ct).ConfigureAwait(false);
        if (!held.Any(have => have.Role == "owner" && have.BranchId is null))
        {
            await assignments.AddAsync(organizationId, userId, "owner", branchId: null, userId, ct).ConfigureAwait(false);
        }

        await assignments.AccountLikeAssignmentsAsync(userId, ct).ConfigureAwait(false);
        await audit.WriteAsync("role.revoked", "user", userId, About(userId, "org_head", null), cancellationToken: ct).ConfigureAwait(false);
    }

    /// <summary>The <c>lastDay</c> of a request: a day of the branch the caller works in, today or later.</summary>
    private LastDay? UntilOf(string role, JsonElement? raw)
    {
        if (raw is not { ValueKind: not JsonValueKind.Null })
        {
            return null;
        }

        var day = Input.Day(raw, "lastDay");
        var timeZone = currentSession.Require().BranchTimeZone;
        if (role == "org_head")
        {
            throw Problem.Invalid("The Organization Head role has no last day. Hand it over instead.");
        }

        return string.CompareOrdinal(day, GymCalendar.GymDay(timeZone, clock.GetCurrentInstant())) < 0
            ? throw Problem.Invalid("lastDay cannot be in the past.")
            : new LastDay(day, timeZone);
    }

    private static bool Rule(JsonElement body, string name, bool before) => Input.Get(body, name) switch
    {
        null or { ValueKind: JsonValueKind.Null } => before,
        { ValueKind: JsonValueKind.True } => true,
        { ValueKind: JsonValueKind.False } => false,
        _ => throw Problem.Invalid($"{name} must be true or false."),
    };

    private static List<ActionLimit> LimitsOf(JsonElement raw)
    {
        if (raw.ValueKind != JsonValueKind.Array || raw.GetArrayLength() > 100)
        {
            throw Problem.Invalid("limits must be a list.");
        }

        List<ActionLimit> limits = [];
        foreach (var item in raw.EnumerateArray())
        {
            var row = Input.RequireObject(item);
            var currency = Input.RequiredString(Input.Get(row, "currency"), "currency", 3).ToUpperInvariant();
            if (currency.Length != 3 || !currency.All(char.IsAsciiLetterUpper))
            {
                throw Problem.Invalid("currency must have three letters.");
            }

            limits.Add(new ActionLimit(
                Input.Choice(Input.Get(row, "kind"), "kind", [.. ApprovalKinds.Limited]), currency, Input.WholeNumber(Input.Get(row, "aboveMinor"), "aboveMinor")));
        }

        return limits.DistinctBy(l => (l.Kind, l.Currency)).Count() == limits.Count
            ? [.. limits.OrderBy(l => $"{l.Kind} {l.Currency}", StringComparer.Ordinal)]
            : throw Problem.Invalid("Set each limit once.");
    }

    private static string LimitText(IReadOnlyList<ActionLimit> limits) =>
        string.Join(", ", limits.Select(l => string.Create(CultureInfo.InvariantCulture, $"{l.Kind} {l.Currency} {l.AboveMinor}")));

    private static string AssignPermission(string role) => $"roles.assign_{role}";

    /// <summary>A role as it was asked for, which may wait for a second person.</summary>
    private sealed record AskedRole(string UserId, string Role, string? BranchId, string? LastDay, bool HandOver);

    private static Dictionary<string, object?> About(string userId, string role, string? branchId) =>
        new() { ["targetUserId"] = userId, ["role"] = role, ["branchId"] = branchId };

    private AssignmentView Present(Reach reach, AssignmentRow row)
    {
        var own = row.UserId == currentSession.Require().UserId;
        var canEnd = mode.ManagesAssignments && !own && reach(AssignPermission(row.Role), row.BranchId);
        return new AssignmentView(
            row.Id, row.UserId, row.DisplayName, row.Email, row.Status, row.Role, GivenRoles.NameOf(row.Role), row.BranchId, row.BranchName, row.Permissions,
            row.Version, row.CreatedAt, row.CreatedByName, row.TwoStep, row.LastLoginAt, row.ExpiresAt, row.ReviewedAt, own, canEnd, canEnd && reach("roles.permissions", row.BranchId));
    }

    /// <summary>The assignment, locked. Somebody else's organization, or a branch out of reach, is simply not there.</summary>
    private async Task<(AssignmentRow Row, Reach Reach)> LockAsync(string id, CancellationToken ct)
    {
        var row = await store.AssignmentAsync(given.OrganizationId, id, forUpdate: true, ct).ConfigureAwait(false);
        var reach = await given.OwnReachAsync(ct).ConfigureAwait(false);
        if (row is null || (row.BranchId is not null && !reach("roles.read", row.BranchId)))
        {
            throw Problem.Missing("Role assignment not found.");
        }

        if (row.UserId == currentSession.Require().UserId)
        {
            throw Problem.Forbidden("You cannot change your own access.");
        }

        await assignments.NeedAssignAsync(row.Role, [row.BranchId], ct).ConfigureAwait(false);
        return (row, reach);
    }

    private async Task<AssignmentView> OneAsync(string organizationId, string id, CancellationToken ct)
    {
        var row = await store.AssignmentAsync(organizationId, id, forUpdate: false, ct).ConfigureAwait(false) ?? throw Problem.Missing("Role assignment not found.");
        return Present(await given.OwnReachAsync(ct).ConfigureAwait(false), row);
    }
}
