using System.Data.Common;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Identity.Application;
using NodaTime;

namespace Forge.Modules.Identity.Infrastructure;

/// <summary>The SQL of features/organization.ts and features/invitations.ts.</summary>
internal sealed class AccessStore(ISqlExecutor sql, IDataScope scope, ICurrentSession currentSession) : IAccessStore
{
    private const string AssignmentSql = """
        SELECT ra.id,ra.user_id,u.display_name,u.email,u.status,ra.role_key,ra.branch_id,b.name,
          coalesce((SELECT json_object_agg(ap.permission_key,ap.allowed ORDER BY ap.permission_key)
            FROM forge.assignment_permissions ap WHERE ap.assignment_id=ra.id),'{}'::json)::text,ra.version,ra.created_at,c.display_name,
          u.mfa_enabled,u.last_login_at,ra.expires_at,ra.reviewed_at
        FROM forge.role_assignments ra JOIN forge.users u ON u.id=ra.user_id
        LEFT JOIN forge.branches b ON b.id=ra.branch_id LEFT JOIN forge.users c ON c.id=ra.created_by
        WHERE ra.organization_id=$1::text AND ra.revoked_at IS NULL
        """;

    private const string InvitationSql = """
        SELECT i.id,i.email,i.display_name,i.role_key,i.branch_id,b.name,
          CASE WHEN i.accepted_at IS NOT NULL THEN 'accepted' WHEN i.revoked_at IS NOT NULL THEN 'revoked'
            WHEN i.expires_at<=now() THEN 'expired' ELSE 'open' END,i.created_at,i.expires_at,c.display_name
        FROM forge.invitations i LEFT JOIN forge.branches b ON b.id=i.branch_id LEFT JOIN forge.users c ON c.id=i.created_by
        WHERE i.organization_id=$1::text
        """;

    public Task LockAsync(string key, CancellationToken ct) => sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtext($1::text))", [key], ct);

    public Task<OrganizationRow?> OrganizationAsync(string organizationId, bool forUpdate, CancellationToken ct) =>
        sql.QuerySingleAsync(
            $"""
            SELECT o.id,o.name,o.version,o.require_two_step,o.approve_new_owners,
              coalesce((SELECT json_agg(json_build_object('kind',l.kind,'currency',l.currency,'aboveMinor',l.above_minor)
                ORDER BY l.kind,l.currency) FROM forge.organization_limits l WHERE l.organization_id=o.id),'[]')::text
            FROM forge.organizations o WHERE o.id=$1::text {(forUpdate ? "FOR UPDATE" : string.Empty)}
            """,
            [organizationId],
            r => new OrganizationRow(
                r.GetString(0), r.GetString(1), r.GetInt32(2), r.GetBoolean(3), r.GetBoolean(4),
                JsonSerializer.Deserialize<List<ActionLimit>>(r.GetString(5), JsonSerializerOptions.Web)!),
            ct);

    public async Task ChangeLimitsAsync(string organizationId, IReadOnlyList<ActionLimit> limits, CancellationToken ct)
    {
        await sql.ExecuteAsync("DELETE FROM forge.organization_limits WHERE organization_id=$1::text", [organizationId], ct).ConfigureAwait(false);
        await sql.ExecuteAsync(
                """
                INSERT INTO forge.organization_limits (organization_id,kind,currency,above_minor)
                SELECT $1::text,k,c,a FROM unnest($2::text[],$3::text[],$4::bigint[]) AS t(k,c,a)
                """,
                [organizationId, limits.Select(l => l.Kind).ToArray(), limits.Select(l => l.Currency).ToArray(), limits.Select(l => l.AboveMinor).ToArray()],
                ct)
            .ConfigureAwait(false);
    }

    public Task<int> OwnerApproversAsync(string organizationId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            """
            SELECT count(DISTINCT u.id)::int FROM forge.role_assignments ra JOIN forge.users u ON u.id=ra.user_id AND u.status='active'
            WHERE ra.organization_id=$1::text AND ra.revoked_at IS NULL AND ra.branch_id IS NULL AND ra.role_key IN ('org_head','owner')
            """,
            [organizationId],
            r => r.GetInt32(0),
            ct);

    public Task<string?> ActiveRoleAsync(string userId, CancellationToken ct) =>
        sql.QuerySingleAsync("SELECT role FROM forge.users WHERE id=$1::text AND status='active'", [userId], r => r.GetString(0), ct);

    public Task<int> WithoutTwoStepAsync(string organizationId, IReadOnlyCollection<string> roles, CancellationToken ct) =>
        sql.QuerySingleAsync(
            """
            SELECT count(DISTINCT u.id)::int FROM forge.role_assignments ra
            JOIN forge.users u ON u.id=ra.user_id AND u.status='active' AND NOT u.mfa_enabled
            WHERE ra.organization_id=$1::text AND ra.revoked_at IS NULL AND ra.role_key=ANY($2::text[])
            """,
            [organizationId, roles.ToArray()],
            r => r.GetInt32(0),
            ct);

    public Task<IReadOnlyList<OrganizationBranch>> BranchesAsync(string organizationId, CancellationToken ct) =>
        sql.QueryAsync(
            "SELECT id,name,currency FROM forge.branches WHERE organization_id=$1::text ORDER BY is_default DESC,created_at,id",
            [organizationId],
            r => new OrganizationBranch(r.GetString(0), r.GetString(1), r.GetString(2)),
            ct);

    public Task ChangeOrganizationAsync(OrganizationRow changed, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.organizations SET name=$2::text,require_two_step=$3::bool,approve_new_owners=$4::bool,version=version+1,
              updated_at=now() WHERE id=$1::text
            """,
            [changed.Id, changed.Name, changed.RequireTwoStep, changed.ApproveNewOwners],
            ct);

    public Task LimitAssignmentAsync(string assignmentId, LastDay? until, CancellationToken ct) =>
        sql.ExecuteAsync(
            "UPDATE forge.role_assignments SET expires_at=($2::text::date+1)::timestamp AT TIME ZONE $3::text WHERE id=$1::text",
            [assignmentId, until?.Day, until?.TimeZone ?? "UTC"],
            ct);

    public Task MarkReviewedAsync(string assignmentId, string by, CancellationToken ct) =>
        sql.ExecuteAsync(
            "UPDATE forge.role_assignments SET reviewed_at=now(),reviewed_by=$2::text,version=version+1 WHERE id=$1::text", [assignmentId, by], ct);

    public Task<IReadOnlyList<string>> ExpiredAssignmentsAsync(CancellationToken ct) =>
        sql.QueryAsync(
            "SELECT id FROM forge.role_assignments WHERE revoked_at IS NULL AND expires_at<=now() ORDER BY expires_at LIMIT 50", [], r => r.GetString(0), ct);

    public Task<ExpiredRole?> LockExpiredAsync(string assignmentId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            """
            SELECT user_id,role_key,branch_id,organization_id FROM forge.role_assignments
            WHERE id=$1::text AND revoked_at IS NULL AND expires_at<=now() FOR UPDATE
            """,
            [assignmentId],
            r => new ExpiredRole(r.GetString(0), r.GetString(1), Text(r, 2), r.GetString(3)),
            ct);

    public Task<IReadOnlyList<AssignmentRow>> AssignmentsAsync(
        string organizationId, IReadOnlyList<string> branchIds, string? pattern, string? role, string? branchId, int? notReviewedForDays, AccessCursor? after, int take,
        CancellationToken ct) =>
        sql.QueryAsync(
            $"""
            {AssignmentSql} AND (ra.branch_id IS NULL OR ra.branch_id=ANY($2::text[]))
              AND ($3::text IS NULL OR (u.display_name||' '||u.email) ILIKE $3::text)
              AND ($4::text IS NULL OR ra.role_key=$4::text) AND ($5::text IS NULL OR ra.branch_id=$5::text)
              AND ($6::timestamptz IS NULL OR (ra.created_at,ra.id) < ($6::timestamptz,$7::text))
              AND ($9::int IS NULL OR coalesce(ra.reviewed_at,ra.created_at) < now()-make_interval(days=>$9::int))
            ORDER BY ra.created_at DESC,ra.id DESC LIMIT $8::int
            """,
            [organizationId, branchIds.ToArray(), pattern, role, branchId, Moment(after), after?.Id, take, notReviewedForDays],
            ReadAssignment,
            ct);

    public async Task<AssignmentRow?> AssignmentAsync(string organizationId, string id, bool forUpdate, CancellationToken ct)
    {
        if (forUpdate)
        {
            await sql.ExecuteAsync(
                    "SELECT 1 FROM forge.role_assignments WHERE id=$1::text AND organization_id=$2::text AND revoked_at IS NULL FOR UPDATE", [id, organizationId], ct)
                .ConfigureAwait(false);
        }

        return await sql.QuerySingleAsync($"{AssignmentSql} AND ra.id=$2::text", [organizationId, id], ReadAssignment, ct).ConfigureAwait(false);
    }

    public Task<bool> HoldsRoleAsync(string organizationId, string userId, string role, string? branchId, CancellationToken ct) =>
        AnyAsync(
            """
            SELECT 1 FROM forge.role_assignments ra WHERE ra.organization_id=$1::text AND ra.user_id=$2::text
              AND ra.role_key=$3::text AND ra.revoked_at IS NULL AND (ra.branch_id IS NULL OR ra.branch_id=$4::text)
            """,
            [organizationId, userId, role, branchId],
            ct);

    public Task<bool> LockPersonAsync(string organizationId, string userId, CancellationToken ct) =>
        AnyAsync(
            """
            SELECT 1 FROM forge.organization_memberships om JOIN forge.users u ON u.id=om.user_id
            WHERE om.organization_id=$1::text AND om.user_id=$2::text AND om.status='active' AND u.status='active' FOR UPDATE OF u
            """,
            [organizationId, userId],
            ct);

    public async Task ChangePermissionsAsync(string assignmentId, IReadOnlyDictionary<string, bool?> changes, CancellationToken ct)
    {
        await sql.ExecuteAsync(
                "DELETE FROM forge.assignment_permissions WHERE assignment_id=$1::text AND permission_key=ANY($2::text[])", [assignmentId, changes.Keys.ToArray()], ct)
            .ConfigureAwait(false);
        var kept = changes.Where(c => c.Value is not null).ToList();
        await sql.ExecuteAsync(
                """
                INSERT INTO forge.assignment_permissions (assignment_id,permission_key,allowed)
                SELECT $1::text,k,a FROM unnest($2::text[],$3::bool[]) AS t(k,a)
                """,
                [assignmentId, kept.Select(c => c.Key).ToArray(), kept.Select(c => c.Value!.Value).ToArray()],
                ct)
            .ConfigureAwait(false);
        await sql.ExecuteAsync("UPDATE forge.role_assignments SET version=version+1 WHERE id=$1::text", [assignmentId], ct).ConfigureAwait(false);
    }

    public async Task CloseAccessAsync(string organizationId, string userId, CancellationToken ct)
    {
        await sql.ExecuteAsync(
                """
                UPDATE forge.organization_memberships om SET status='ended' WHERE om.organization_id=$1::text AND om.user_id=$2::text
                  AND NOT EXISTS (SELECT 1 FROM forge.role_assignments ra WHERE ra.organization_id=om.organization_id
                    AND ra.user_id=om.user_id AND ra.revoked_at IS NULL)
                """,
                [organizationId, userId],
                ct)
            .ConfigureAwait(false);
        // Signed out only when no branch is left in any organization, so this looks at all of them.
        await scope.AcrossOrganizationsAsync(
                currentSession.Session,
                () => sql.ExecuteAsync(
                    """
                    UPDATE forge.sessions s SET revoked_at=now(),revoke_reason='access_ended' WHERE s.user_id=$1::text AND s.revoked_at IS NULL
                      AND NOT EXISTS (SELECT 1 FROM forge.user_branches ub WHERE ub.user_id=s.user_id)
                    """,
                    [userId],
                    ct),
                ct)
            .ConfigureAwait(false);
    }

    public Task<IReadOnlyList<InvitationRow>> InvitationsAsync(
        string organizationId, IReadOnlyList<string> branchIds, bool openOnly, AccessCursor? after, int take, CancellationToken ct) =>
        sql.QueryAsync(
            $"""
            {InvitationSql} AND (i.branch_id IS NULL OR i.branch_id=ANY($2::text[]))
              AND (NOT $3::bool OR (i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()))
              AND ($4::timestamptz IS NULL OR (i.created_at,i.id) < ($4::timestamptz,$5::text))
            ORDER BY i.created_at DESC,i.id DESC LIMIT $6::int
            """,
            [organizationId, branchIds.ToArray(), openOnly, Moment(after), after?.Id, take],
            ReadInvitation,
            ct);

    public Task<InvitationRow?> InvitationAsync(string organizationId, string id, bool forUpdate, CancellationToken ct) =>
        sql.QuerySingleAsync(
            $"{InvitationSql} AND i.id=$2::text {(forUpdate ? "FOR UPDATE OF i" : string.Empty)}", [organizationId, id], ReadInvitation, ct);

    public Task<string?> UserIdByEmailAsync(string email, CancellationToken ct) =>
        sql.QuerySingleAsync("SELECT id FROM forge.users WHERE lower(email)=$1::text", [email], r => r.GetString(0), ct);

    public Task<(string Id, bool Expired)?> WaitingInvitationAsync(string organizationId, string email, string role, string? branchId, CancellationToken ct) =>
        sql.QuerySingleAsync<(string, bool)?>(
            """
            SELECT id,expires_at<=now() FROM forge.invitations WHERE organization_id=$1::text AND lower(email)=$2::text
              AND role_key=$3::text AND coalesce(branch_id,'')=coalesce($4::text,'') AND accepted_at IS NULL AND revoked_at IS NULL FOR UPDATE
            """,
            [organizationId, email, role, branchId],
            r => (r.GetString(0), r.GetBoolean(1)),
            ct);

    public Task WithdrawInvitationAsync(string id, CancellationToken ct) =>
        sql.ExecuteAsync("UPDATE forge.invitations SET revoked_at=now() WHERE id=$1::text", [id], ct);

    public Task InsertInvitationAsync(NewInvitation invitation, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.invitations (id,organization_id,branch_id,role_key,email,display_name,token_hash,created_by,expires_at)
            VALUES ($1::text,$2::text,$3::text,$4::text,$5::text,$6::text,$7::text,$8::text,now()+interval '7 days')
            """,
            [invitation.Id, invitation.OrganizationId, invitation.BranchId, invitation.Role, invitation.Email, invitation.DisplayName, invitation.TokenHash, invitation.CreatedBy],
            ct);

    public Task<OpenInvitation?> OpenInvitationAsync(string tokenHash, bool forUpdate, CancellationToken ct) =>
        sql.QuerySingleAsync(
            $"""
            SELECT i.id,i.organization_id,o.name,i.branch_id,b.name,i.role_key,i.email,i.display_name,i.created_by,i.expires_at,u.id,c.role
            FROM forge.invitations i JOIN forge.organizations o ON o.id=i.organization_id
            LEFT JOIN forge.branches b ON b.id=i.branch_id LEFT JOIN forge.users u ON lower(u.email)=lower(i.email)
            LEFT JOIN forge.users c ON c.id=i.created_by AND c.status='active'
            WHERE i.token_hash=$1::text AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at>now()
            {(forUpdate ? "FOR UPDATE OF i" : string.Empty)}
            """,
            [tokenHash],
            r => new OpenInvitation(
                r.GetString(0), r.GetString(1), r.GetString(2), Text(r, 3), Text(r, 4), r.GetString(5), r.GetString(6), r.GetString(7), r.GetString(8),
                Format(r, 9), Text(r, 10), Text(r, 11)),
            ct);

    public Task<string?> ConfirmableAccountAsync(string userId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            """
            SELECT auth_user_id::text FROM forge.users WHERE id=$1::text AND status='active' AND NOT auth_change_pending
              AND (locked_until IS NULL OR locked_until<=now())
            """,
            [userId],
            r => Text(r, 0),
            ct);

    public Task AcceptInvitationAsync(string id, string userId, CancellationToken ct) =>
        sql.ExecuteAsync("UPDATE forge.invitations SET accepted_at=now(),accepted_by=$2::text WHERE id=$1::text", [id, userId], ct);

    public Task<string?> PlaceOfAsync(string userId, string organizationId, string? branchId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            """
            SELECT ub.branch_id FROM forge.user_branches ub JOIN forge.branches b ON b.id=ub.branch_id
            WHERE ub.user_id=$1::text AND b.organization_id=$2::text ORDER BY (b.id=$3::text) DESC NULLS LAST,b.is_default DESC,b.id LIMIT 1
            """,
            [userId, organizationId, branchId],
            r => r.GetString(0),
            ct);

    private async Task<bool> AnyAsync(string query, IReadOnlyList<object?> args, CancellationToken ct) =>
        await sql.QuerySingleAsync(query, args, _ => 1, ct).ConfigureAwait(false) == 1;

    private static AssignmentRow ReadAssignment(DbDataReader r) => new(
        r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4), r.GetString(5), Text(r, 6), Text(r, 7),
        JsonSerializer.Deserialize<Dictionary<string, bool>>(r.GetString(8))!, r.GetInt32(9), Format(r, 10), Text(r, 11),
        r.GetBoolean(12), When(r, 13), When(r, 14), When(r, 15));

    private static InvitationRow ReadInvitation(DbDataReader r) => new(
        r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), Text(r, 4), Text(r, 5), r.GetString(6), Format(r, 7), Format(r, 8), Text(r, 9));

    private static Instant? Moment(AccessCursor? after) => after is null ? null : JsTimestamp.Parse(after.CreatedAt);

    private static string? Text(DbDataReader r, int i) => r.IsDBNull(i) ? null : r.GetString(i);

    private static string? When(DbDataReader r, int i) => r.IsDBNull(i) ? null : Format(r, i);

    private static string Format(DbDataReader r, int i) => JsTimestamp.Format(r.GetFieldValue<Instant>(i));
}
