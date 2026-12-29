using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Security;

/// <inheritdoc />
internal sealed class RoleAssignments(
    ISqlExecutor sql, ICurrentSession currentSession, PermissionMode mode, OrganizationTables tables, IDataScope scope) : IRoleAssignments
{
    /// <summary>
    /// A role given until a day stops counting at that moment; <c>forge-expired-roles</c> ends it for good. Read through the
    /// row, so that a database without the column still answers.
    /// </summary>
    public const string NotExpiredSql =
        "((to_jsonb(ra)->>'expires_at') IS NULL OR (to_jsonb(ra)->>'expires_at')::timestamptz>now())";

    /// <summary>
    /// What a person holds in the organization of a branch: the assignments for that branch and for the whole
    /// organization. Read with every request, so a change counts from the next one on.
    /// </summary>
    public static string StoredSql(string user, string branch) =>
        $$"""
        (SELECT json_build_object('organizationId',o.id,'organizationName',o.name,
            'requireTwoStep',(to_jsonb(o)->>'require_two_step')::boolean,'assignments',coalesce((
            SELECT json_agg(json_build_object('role',ra.role_key,'branchId',ra.branch_id,'changes',coalesce((
              SELECT json_object_agg(ap.permission_key,ap.allowed) FROM forge.assignment_permissions ap
              WHERE ap.assignment_id=ra.id),'{}'::json)))
            FROM forge.role_assignments ra
            JOIN forge.organization_memberships om ON om.organization_id=ra.organization_id AND om.user_id=ra.user_id
            WHERE ra.user_id={{user}} AND ra.organization_id=o.id AND ra.revoked_at IS NULL AND om.status='active'
              AND {{NotExpiredSql}} AND (ra.branch_id IS NULL OR ra.branch_id={{branch}})),'[]'::json))::text
          FROM forge.organizations o JOIN forge.branches ob ON ob.organization_id=o.id WHERE ob.id={{branch}})
        """;

    public static StoredAccess? Read(string? json) =>
        json is null ? null : JsonSerializer.Deserialize<StoredAccess>(json, JsonSerializerOptions.Web);

    public Task<bool> ReadyAsync(CancellationToken cancellationToken) => tables.ReadyAsync(sql, cancellationToken);

    public async Task<StoredAccess?> StoredAsync(string userId, string branchId, CancellationToken cancellationToken) =>
        await ReadyAsync(cancellationToken).ConfigureAwait(false)
            ? Read(await sql.QuerySingleAsync(
                    $"SELECT {StoredSql("$1::text", "$2::text")}", [userId, branchId], r => r.IsDBNull(0) ? null : r.GetString(0), cancellationToken)
                .ConfigureAwait(false))
            : null;

    public async Task<IReadOnlyList<LiveAssignment>> LiveAsync(string organizationId, string userId, bool forUpdate, CancellationToken cancellationToken)
    {
        var rows = await sql.QueryAsync(
                $$"""
                SELECT ra.id,ra.role_key,ra.branch_id,ra.version,coalesce((
                  SELECT json_object_agg(ap.permission_key,ap.allowed) FROM forge.assignment_permissions ap WHERE ap.assignment_id=ra.id),'{}'::json)::text
                FROM forge.role_assignments ra
                WHERE ra.organization_id=$1::text AND ra.user_id=$2::text AND ra.revoked_at IS NULL AND {{NotExpiredSql}}
                ORDER BY ra.created_at,ra.id {{(forUpdate ? "FOR UPDATE OF ra" : string.Empty)}}
                """,
                [organizationId, userId],
                r => new LiveAssignment(
                    r.GetString(0), r.GetString(1), r.IsDBNull(2) ? null : r.GetString(2), r.GetInt32(3),
                    JsonSerializer.Deserialize<Dictionary<string, bool>>(r.GetString(4))!),
                cancellationToken)
            .ConfigureAwait(false);
        return [.. rows.OrderByDescending(a => PermissionCatalogue.RankOf(a.Role))];
    }

    public Task JoinAsync(string organizationId, string userId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.organization_memberships (organization_id,user_id) VALUES ($1::text,$2::text)
            ON CONFLICT (organization_id,user_id) DO UPDATE SET status='active'
            """,
            [organizationId, userId],
            cancellationToken);

    public async Task<string> AddAsync(string organizationId, string userId, string role, string? branchId, string? by, CancellationToken cancellationToken)
    {
        var id = ForgeId.New("ras");
        await sql.ExecuteAsync(
                """
                INSERT INTO forge.role_assignments (id,organization_id,user_id,role_key,branch_id,created_by)
                VALUES ($1::text,$2::text,$3::text,$4::text,$5::text,$6::text)
                """,
                [id, organizationId, userId, role, branchId, by],
                cancellationToken)
            .ConfigureAwait(false);
        return id;
    }

    public Task EndAsync(IReadOnlyList<string> ids, string? by, CancellationToken cancellationToken) =>
        ids.Count == 0
            ? Task.CompletedTask
            : sql.ExecuteAsync(
                "UPDATE forge.role_assignments SET revoked_at=now(),revoked_by=$2::text,version=version+1 WHERE id=ANY($1::text[]) AND revoked_at IS NULL",
                [ids.ToArray(), by],
                cancellationToken);

    public async Task<IReadOnlyList<RoleChange>> AssignLikeAccountAsync(
        string organizationId, string userId, string role, IReadOnlyList<string> branchIds, string? by, CancellationToken cancellationToken)
    {
        if (!await ReadyAsync(cancellationToken).ConfigureAwait(false))
        {
            return [];
        }

        await JoinAsync(organizationId, userId, cancellationToken).ConfigureAwait(false);
        var current = await LiveAsync(organizationId, userId, forUpdate: true, cancellationToken).ConfigureAwait(false);
        if (mode.ManagesAssignments && current.Select(a => Legacy(a.Role)).Distinct(StringComparer.Ordinal).Count() > 1)
        {
            throw Problem.Conflict("This person has different roles in different branches. Change them in Roles & Assignments.");
        }

        // Without assignments in force an Owner's role is always for every branch.
        IReadOnlyList<string?> places = role == "owner" && !mode.ManagesAssignments ? [null] : [.. branchIds];
        bool Matches(LiveAssignment have, string? place) =>
            Legacy(have.Role) == Legacy(role) && (have.BranchId == place || have.BranchId is null);
        var ended = current.Where(have => !places.Any(place => Matches(have, place))).ToList();
        var added = places.Where(place => !current.Any(have => Matches(have, place))).ToList();
        await EndAsync([.. ended.Select(have => have.Id)], by, cancellationToken).ConfigureAwait(false);
        foreach (var place in added)
        {
            await AddAsync(organizationId, userId, role, place, by, cancellationToken).ConfigureAwait(false);
        }

        return
        [
            .. ended.Select(have => new RoleChange("role.revoked", have.Role, have.BranchId)),
            .. added.Select(place => new RoleChange("role.assigned", role, place)),
        ];
    }

    public async Task AccountLikeAssignmentsAsync(string userId, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync(
                """
                DELETE FROM forge.user_branches ub WHERE ub.user_id=$1::text AND NOT EXISTS (
                  SELECT 1 FROM forge.role_assignments ra JOIN forge.branches b ON b.organization_id=ra.organization_id
                  WHERE ra.user_id=$1::text AND ra.revoked_at IS NULL AND b.id=ub.branch_id AND (ra.branch_id IS NULL OR ra.branch_id=b.id))
                """,
                [userId],
                cancellationToken)
            .ConfigureAwait(false);
        await sql.ExecuteAsync(
                """
                INSERT INTO forge.user_branches (user_id,branch_id)
                SELECT DISTINCT $1::text,b.id FROM forge.role_assignments ra JOIN forge.branches b ON b.organization_id=ra.organization_id
                WHERE ra.user_id=$1::text AND ra.revoked_at IS NULL AND (ra.branch_id IS NULL OR ra.branch_id=b.id)
                ON CONFLICT DO NOTHING
                """,
                [userId],
                cancellationToken)
            .ConfigureAwait(false);
        var held = await scope.AcrossOrganizationsAsync(
                currentSession.Session,
                () => sql.QueryAsync(
                    "SELECT DISTINCT role_key FROM forge.role_assignments WHERE user_id=$1::text AND revoked_at IS NULL", [userId], r => r.GetString(0), cancellationToken),
                cancellationToken)
            .ConfigureAwait(false);
        if (held.MinBy(PermissionCatalogue.RankOf) is { } weakest)
        {
            await sql.ExecuteAsync(
                    "UPDATE forge.users SET role=$2::text,version=version+1 WHERE id=$1::text AND role<>$2::text", [userId, Legacy(weakest)], cancellationToken)
                .ConfigureAwait(false);
        }
    }

    public async Task<bool> HasHeadAsync(string organizationId, CancellationToken cancellationToken) =>
        (await sql.QueryAsync(
                """
                SELECT 1 FROM forge.role_assignments ra JOIN forge.users u ON u.id=ra.user_id
                WHERE ra.organization_id=$1::text AND ra.role_key='org_head' AND ra.revoked_at IS NULL AND u.status='active' LIMIT 1
                """,
                [organizationId],
                r => r.GetInt32(0),
                cancellationToken)
            .ConfigureAwait(false)).Count > 0;

    public async Task<bool> MayAtAsync(string permission, string? branchId, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        if (branchId == session.BranchId)
        {
            return session.Can(permission);
        }

        if (session.Access.Everywhere.Contains(permission))
        {
            return true;
        }

        if (branchId is null || !mode.UsesAssignments)
        {
            return false;
        }

        // Somewhere else their assignments there decide, never the ones here.
        var there = await StoredAsync(session.UserId, branchId, cancellationToken).ConfigureAwait(false);
        return PermissionCatalogue.Effective(mode, session.Role, there?.Assignments ?? []).Contains(permission);
    }

    public async Task<Reach> ReachOfAsync(string organizationId, string userId, string role, CancellationToken cancellationToken)
    {
        var held = await LiveAsync(organizationId, userId, forUpdate: false, cancellationToken).ConfigureAwait(false);
        var places = new Dictionary<string, IReadOnlySet<string>>(StringComparer.Ordinal);
        return (permission, branchId) =>
        {
            var place = branchId ?? string.Empty;
            if (!places.TryGetValue(place, out var allowed))
            {
                allowed = PermissionCatalogue.Effective(mode, role, [.. held.Where(a => a.BranchId is null || a.BranchId == branchId).Select(a => a.Grant)]);
                places[place] = allowed;
            }

            return allowed.Contains(permission);
        };
    }

    public async Task<IReadOnlyList<string>> BranchesWhereAsync(string permission, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var organizationId = session.Access.OrganizationId ?? string.Empty;
        var reach = await ReachOfAsync(organizationId, session.UserId, session.Role, cancellationToken).ConfigureAwait(false);
        var branches = await sql.QueryAsync(
                "SELECT id FROM forge.branches WHERE organization_id=$1::text", [organizationId], r => r.GetString(0), cancellationToken)
            .ConfigureAwait(false);
        return [.. branches.Where(id => reach(permission, id))];
    }

    public async Task NeedAssignAsync(string role, IEnumerable<string?> branchIds, CancellationToken cancellationToken)
    {
        foreach (var branchId in branchIds.Distinct(StringComparer.Ordinal))
        {
            if (!await MayAtAsync($"roles.assign_{role}", branchId, cancellationToken).ConfigureAwait(false))
            {
                throw Problem.Forbidden(
                    $"You cannot assign the {PermissionCatalogue.Role(role)?.Name} role in {(branchId is null ? "the whole organization" : "that branch")}.");
            }
        }
    }

    public async Task NeedManageAsync(string userId, CancellationToken cancellationToken)
    {
        if (!mode.ManagesAssignments)
        {
            return;
        }

        var organizationId = currentSession.Require().Access.OrganizationId ?? string.Empty;
        foreach (var held in await LiveAsync(organizationId, userId, forUpdate: false, cancellationToken).ConfigureAwait(false))
        {
            if (!await MayAtAsync($"roles.assign_{held.Role}", held.BranchId, cancellationToken).ConfigureAwait(false))
            {
                throw Problem.Forbidden("This person's role is outside what you can manage.");
            }
        }

        if (await BelongsElsewhereAsync(userId, organizationId, cancellationToken).ConfigureAwait(false))
        {
            throw Problem.Forbidden("This account also belongs to another organization. Only its holder can change it.");
        }
    }

    /// <summary>Whether somebody has a role in another organization, whose rows the signed-in person's own scope does not show.</summary>
    private async Task<bool> BelongsElsewhereAsync(string userId, string organizationId, CancellationToken cancellationToken) =>
        await scope.AcrossOrganizationsAsync(
                currentSession.Require(),
                () => sql.QuerySingleAsync(
                    "SELECT 1 FROM forge.role_assignments WHERE user_id=$1::text AND organization_id<>$2::text AND revoked_at IS NULL LIMIT 1",
                    [userId, organizationId],
                    _ => 1,
                    cancellationToken),
                cancellationToken)
            .ConfigureAwait(false) == 1;

    public async Task LastHeadGuardAsync(string organizationId, string userId, CancellationToken cancellationToken)
    {
        await sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtext('forge-active-owners'))", [], cancellationToken).ConfigureAwait(false);
        var heads = await sql.QueryAsync(
                """
                SELECT ra.user_id FROM forge.role_assignments ra JOIN forge.users u ON u.id=ra.user_id
                WHERE ra.organization_id=$1::text AND ra.role_key='org_head' AND ra.revoked_at IS NULL AND u.status='active'
                """,
                [organizationId],
                r => r.GetString(0),
                cancellationToken)
            .ConfigureAwait(false);
        if (heads.Contains(userId, StringComparer.Ordinal) && heads.All(head => head == userId))
        {
            throw Problem.Conflict("The organization must keep an active Organization Head.", "last-organization-head");
        }
    }

    private static string Legacy(string role) => PermissionCatalogue.Role(role)?.Legacy ?? role;
}

/// <summary>Remembers that the organization tables are there: databases only move forward.</summary>
internal sealed class OrganizationTables
{
    private volatile bool _ready;

    public async Task<bool> ReadyAsync(ISqlExecutor sql, CancellationToken cancellationToken)
    {
        if (!_ready)
        {
            _ready = await sql.QuerySingleAsync(
                    "SELECT to_regclass('forge.role_assignments') IS NOT NULL", [], r => r.GetBoolean(0), cancellationToken)
                .ConfigureAwait(false);
        }

        return _ready;
    }
}
