using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Identity.Application;
using NodaTime;

namespace Forge.Modules.Identity.Infrastructure;

/// <summary>The SQL of identity/routes.ts, session.ts, mfa.ts and the accounts half of admin.ts (parameters cast explicitly).</summary>
internal sealed class IdentityStore(ISqlExecutor sql, IUserSessions sessions) : IIdentityStore
{
    /// <summary>Read through the row, so a database without the column answers null (no deadline).</summary>
    private const string TemporaryPasswordDeadline =
        "CASE WHEN u.must_change_password THEN (to_jsonb(u)->>'temporary_password_expires_at')::timestamptz END";

    private const string UserColumns =
        "u.id,u.display_name,u.role,u.auth_user_id::text,u.email,u.mfa_enabled,u.must_change_password,u.status,u.auth_change_pending,u.auth_password_version,u.auth_self_change,u.locked_until," + TemporaryPasswordDeadline;

    private const string AccountColumns =
        "u.id,u.email,u.display_name,u.role,u.status,u.must_change_password,u.mfa_enabled,u.member_id,u.trainer_id,u.version,u.auth_user_id::text";

    public Task LockAsync(string key, CancellationToken ct) =>
        sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtext($1::text))", [key], ct);

    public async Task<bool> AnyBranchAsync(CancellationToken ct) =>
        await sql.QuerySingleAsync("SELECT 1 FROM forge.branches LIMIT 1", [], _ => 1, ct).ConfigureAwait(false) == 1;

    public Task<string?> SetupTokenAsync(string tokenHash, CancellationToken ct) =>
        sql.QuerySingleAsync(
            "SELECT id FROM forge.setup_tokens WHERE token_hash=$1::text AND used_at IS NULL AND expires_at>now() FOR UPDATE", [tokenHash], r => r.GetString(0), ct);

    public Task UseSetupTokenAsync(string id, CancellationToken ct) =>
        sql.ExecuteAsync("UPDATE forge.setup_tokens SET used_at=now() WHERE id=$1::text", [id], ct);

    public Task InsertBranchAsync(NewBranch branch, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
            VALUES ($1::text,$2::text,$3::text,$4::text,$5::text,$6::int,true,1,$7::timestamptz)
            """,
            [branch.Id, branch.Name, branch.TimeZone, branch.Currency, branch.DefaultCountryCode, branch.FinancialYearStartMonth, branch.CreatedAt],
            ct);

    public Task InsertPoliciesAsync(string branchId, string policiesJson, string userId, Instant now, CancellationToken ct) =>
        sql.ExecuteAsync(
            "INSERT INTO forge.settings (branch_id,key,version,updated_by,updated_at,value) VALUES ($1::text,'policies',1,$2::text,$3::timestamptz,$4::jsonb)",
            [branchId, userId, now, policiesJson],
            ct);

    public async Task InsertUserAsync(NewUser user, IReadOnlyList<string> branchIds, CancellationToken ct)
    {
        await sql.ExecuteAsync(
                """
                INSERT INTO forge.users (id,email,display_name,auth_user_id,role,status,must_change_password,failed_login_count,security_stamp,member_id,trainer_id,version,created_at)
                VALUES ($1::text,$2::text,$3::text,$4::uuid,$5::text,'active',$6::bool,0,$7::text,$8::text,$9::text,1,$10::timestamptz)
                """,
                [user.Id, user.Email, user.DisplayName, user.AuthUserId, user.Role, user.MustChangePassword, user.SecurityStamp, user.MemberId, user.TrainerId, user.CreatedAt],
                ct)
            .ConfigureAwait(false);
        await sql.ExecuteAsync("INSERT INTO forge.user_branches (user_id,branch_id) SELECT $1::text,unnest($2::text[])", [user.Id, branchIds.ToArray()], ct)
            .ConfigureAwait(false);
    }

    public Task<UserRecord?> UserByEmailAsync(string email, CancellationToken ct) =>
        sql.QuerySingleAsync($"SELECT {UserColumns} FROM forge.users u WHERE lower(u.email)=$1::text", [email], ReadUser, ct);

    public async Task<bool> EmailExistsAsync(string email, CancellationToken ct) =>
        await sql.QuerySingleAsync("SELECT 1 FROM forge.users WHERE lower(email)=$1::text", [email], _ => 1, ct).ConfigureAwait(false) == 1;

    public Task<bool> RecordFailedLoginAsync(string userId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            """
            UPDATE forge.users SET failed_login_count=CASE WHEN failed_login_count>=4 THEN 0 ELSE failed_login_count+1 END,
              locked_until=CASE WHEN failed_login_count>=4 THEN now()+interval '15 minutes' ELSE locked_until END
            WHERE id=$1::text AND (locked_until IS NULL OR locked_until<=now()) RETURNING coalesce(locked_until>now(),false)
            """,
            [userId],
            r => r.GetBoolean(0),
            ct);

    public Task<AuditActor?> AccountActorAsync(string userId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            """
            SELECT u.role,b.branch_id FROM forge.users u JOIN forge.user_branches b ON b.user_id=u.id
            WHERE u.id=$1::text ORDER BY b.branch_id LIMIT 1
            """,
            [userId],
            r => new AuditActor(userId, r.GetString(0), r.GetString(1)),
            ct);

    public Task<IReadOnlyList<AccountActivity>> ActivityAsync(string userId, IReadOnlyList<string> actions, CancellationToken ct) =>
        sql.QueryAsync(
            """
            SELECT id,action,occurred_at,ip_address,metadata->>'method',(metadata->>'locked')::boolean IS TRUE,actor_user_id IS NOT DISTINCT FROM $1::text
            FROM forge.audit_events WHERE entity_type='user' AND entity_id=$1::text AND action=ANY($2::text[])
            ORDER BY occurred_at DESC,id DESC LIMIT 15
            """,
            [userId, actions.ToArray()],
            r => new AccountActivity(r.GetString(0), r.GetString(1), Format(r, 2), Text(r, 3), Text(r, 4), r.GetBoolean(5), r.GetBoolean(6)),
            ct);

    public Task<UserRecord?> LockLoginUserAsync(string userId, string authUserId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            $"""
            SELECT {UserColumns} FROM forge.users u WHERE u.id=$1::text AND u.status='active' AND (NOT u.auth_change_pending OR u.auth_self_change IS NOT NULL)
              AND u.auth_user_id=$2::uuid AND (u.locked_until IS NULL OR u.locked_until <= now()) FOR UPDATE
            """,
            [userId, authUserId],
            ReadUser,
            ct);

    public Task<UserRecord?> LockUserAsync(string userId, CancellationToken ct) =>
        sql.QuerySingleAsync($"SELECT {UserColumns} FROM forge.users u WHERE u.id=$1::text FOR UPDATE", [userId], ReadUser, ct);

    public Task FinishSelfChangeAsync(string userId, bool completed, string change, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.users SET auth_change_pending=false,auth_self_change=NULL,
              auth_password_version=CASE WHEN $2::bool THEN $3::text ELSE auth_password_version END,
              must_change_password=CASE WHEN $2::bool THEN false ELSE must_change_password END WHERE id=$1::text
            """,
            [userId, completed, change],
            ct);

    public Task<string?> FirstBranchAsync(string userId, CancellationToken ct) =>
        sql.QuerySingleAsync("SELECT branch_id FROM forge.user_branches WHERE user_id=$1::text ORDER BY branch_id LIMIT 1", [userId], r => r.GetString(0), ct);

    public Task ResetFailuresAsync(string userId, CancellationToken ct) =>
        sql.ExecuteAsync("UPDATE forge.users SET failed_login_count=0,locked_until=NULL WHERE id=$1::text", [userId], ct);

    public Task InsertChallengeAsync(string id, string userId, string tokenHash, string authSessionId, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.mfa_challenges (id,user_id,token_hash,expires_at,created_at,auth_session_id)
            VALUES ($1::text,$2::text,$3::text,now()+interval '5 minutes',now(),$4::uuid)
            """,
            [id, userId, tokenHash, authSessionId],
            ct);

    public Task TouchLastLoginAsync(string userId, CancellationToken ct) =>
        sql.ExecuteAsync("UPDATE forge.users SET last_login_at=now() WHERE id=$1::text", [userId], ct);

    public Task<string?> SessionBranchAsync(string userId, string? preferredBranch, CancellationToken ct) =>
        sql.QuerySingleAsync(
            """
            SELECT b.id FROM forge.branches b JOIN forge.user_branches ub ON ub.branch_id=b.id WHERE ub.user_id=$1::text
            ORDER BY (b.id=$2::text) DESC NULLS LAST, b.is_default DESC, b.created_at, b.id LIMIT 1
            """,
            [userId, preferredBranch],
            r => r.GetString(0),
            ct);

    public Task InsertSessionAsync(NewSession session, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.sessions (id,user_id,active_branch_id,auth_session_id,created_at,last_seen_at,absolute_expires_at,idle_expires_at,client_summary)
            VALUES ($1::text,$2::text,$3::text,$4::uuid,$5::timestamptz,$5::timestamptz,$6::timestamptz,$7::timestamptz,$8::text)
            """,
            [session.Id, session.UserId, session.BranchId, session.AuthSessionId, session.CreatedAt, session.AbsoluteExpiresAt, session.IdleExpiresAt, session.ClientSummary],
            ct);

    public async Task<bool> SessionActiveAsync(string sessionId, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                "SELECT 1 FROM forge.sessions WHERE id=$1::text AND revoked_at IS NULL AND least(idle_expires_at,absolute_expires_at)>now()", [sessionId], _ => 1, ct)
            .ConfigureAwait(false) == 1;

    public async Task BeginSelfChangeAsync(string userId, string operation, CancellationToken ct)
    {
        await sql.ExecuteAsync(
                "UPDATE forge.users SET auth_change_pending=true,auth_self_change=$2::text,security_stamp=$2::text,version=version+1 WHERE id=$1::text",
                [userId, operation],
                ct)
            .ConfigureAwait(false);
        await sessions.EndAllAsync(userId, "password_changed", ct).ConfigureAwait(false);
    }

    public async Task<bool> SelfChangePendingAsync(string userId, string operation, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                "SELECT 1 FROM forge.users WHERE id=$1::text AND auth_self_change=$2::text AND auth_change_pending FOR UPDATE", [userId, operation], _ => 1, ct)
            .ConfigureAwait(false) == 1;

    public Task CompleteSelfChangeAsync(string userId, string operation, CancellationToken ct) =>
        sql.ExecuteAsync(
            "UPDATE forge.users SET must_change_password=false,auth_change_pending=false,auth_self_change=NULL,auth_password_version=$2::text,failed_login_count=0 WHERE id=$1::text",
            [userId, operation],
            ct);

    public Task<SwitchTarget?> BranchAsync(string branchId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            "SELECT id,name,currency,time_zone FROM forge.branches WHERE id=$1::text",
            [branchId],
            r => new SwitchTarget(r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3)),
            ct);

    public Task AddUserBranchAsync(string userId, string branchId, CancellationToken ct) =>
        sql.ExecuteAsync("INSERT INTO forge.user_branches (user_id,branch_id) VALUES ($1::text,$2::text) ON CONFLICT DO NOTHING", [userId, branchId], ct);

    public async Task<bool> HasBranchAsync(string userId, string branchId, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                "SELECT 1 FROM forge.user_branches WHERE user_id=$1::text AND branch_id=$2::text FOR SHARE", [userId, branchId], _ => 1, ct)
            .ConfigureAwait(false) == 1;

    public async Task<bool> SetActiveBranchAsync(string sessionId, string branchId, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                "UPDATE forge.sessions SET active_branch_id=$2::text WHERE id=$1::text AND revoked_at IS NULL RETURNING id", [sessionId, branchId], r => r.GetString(0), ct)
            .ConfigureAwait(false) is not null;

    public Task<AccountRecord?> AccountAsync(string userId, string branchId, bool crossBranch, bool forUpdate, CancellationToken ct) =>
        sql.QuerySingleAsync(
            $"""
            SELECT {AccountColumns} FROM forge.users u
            WHERE u.id=$1::text AND ($3::bool OR EXISTS(SELECT 1 FROM forge.user_branches WHERE user_id=u.id AND branch_id=$2::text))
            {(forUpdate ? "FOR UPDATE OF u" : string.Empty)}
            """,
            [userId, branchId, crossBranch],
            r => new AccountRecord(
                r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4), r.GetBoolean(5), r.GetBoolean(6), Text(r, 7), Text(r, 8), r.GetInt32(9),
                Text(r, 10)),
            ct);

    public Task NameOrganizationAsync(string organizationId, string name, CancellationToken ct) =>
        sql.ExecuteAsync("UPDATE forge.organizations SET name=$2::text,updated_at=now() WHERE id=$1::text", [organizationId, name], ct);

    public Task<IReadOnlyList<string>> UserBranchesAsync(string userId, CancellationToken ct) =>
        sql.QueryAsync("SELECT branch_id FROM forge.user_branches WHERE user_id=$1::text ORDER BY branch_id", [userId], r => r.GetString(0), ct);

    public async Task<bool> HasOtherBranchAsync(string userId, string branchId, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                "SELECT 1 FROM forge.user_branches WHERE user_id=$1::text AND branch_id<>$2::text LIMIT 1", [userId, branchId], _ => 1, ct)
            .ConfigureAwait(false) == 1;

    public async Task<bool> WouldOrphanBranchAsync(string userId, IReadOnlyList<string> remaining, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                """
                SELECT 1 FROM forge.user_branches ub WHERE ub.user_id=$1::text AND NOT (ub.branch_id=ANY($2::text[]))
                  AND NOT EXISTS (SELECT 1 FROM forge.user_branches other JOIN forge.users u ON u.id=other.user_id
                    WHERE other.branch_id=ub.branch_id AND other.user_id<>$1::text AND u.role='owner' AND u.status='active')
                LIMIT 1
                """,
                [userId, remaining.ToArray()],
                _ => 1,
                ct)
            .ConfigureAwait(false) == 1;

    public async Task<int> ExistingBranchCountAsync(IReadOnlyList<string> branchIds, CancellationToken ct) =>
        (await sql.QueryAsync("SELECT id FROM forge.branches WHERE id=ANY($1::text[])", [branchIds.ToArray()], r => r.GetString(0), ct).ConfigureAwait(false)).Count;

    public async Task<bool> LinkableMemberAsync(string memberId, IReadOnlyList<string> branchIds, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                "SELECT 1 FROM forge.members WHERE id=$1::text AND branch_id=ANY($2::text[]) AND status<>'anonymized' FOR SHARE", [memberId, branchIds.ToArray()], _ => 1, ct)
            .ConfigureAwait(false) == 1;

    public async Task<bool> LinkableTrainerAsync(string trainerId, IReadOnlyList<string> branchIds, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                "SELECT 1 FROM forge.trainers WHERE id=$1::text AND branch_id=ANY($2::text[]) AND status='active' FOR SHARE", [trainerId, branchIds.ToArray()], _ => 1, ct)
            .ConfigureAwait(false) == 1;

    /// <summary>
    /// The branches of the list: this one, or all. With assignments in force "all" means the ones whose accounts the reader may see.
    /// </summary>
    private const string UserInScope = """
        (ub.branch_id=$2::text OR ($1::bool AND ($7::text[] IS NULL OR ub.branch_id=ANY($7::text[]))))
        """;

    public Task<IReadOnlyList<UserListItem>> UsersAsync(
        bool allBranches, string branchId, IReadOnlyList<string>? readableBranches, string? pattern, UserCursor? after, int take, CancellationToken ct) =>
        sql.QueryAsync(
            $"""
            SELECT u.id,u.email,u.display_name,u.role,u.status,u.must_change_password,u.mfa_enabled,u.member_id,u.trainer_id,u.version,u.created_at,
              ARRAY(SELECT ub.branch_id FROM forge.user_branches ub WHERE ub.user_id=u.id
                AND {UserInScope} ORDER BY ub.branch_id),{TemporaryPasswordDeadline}
            FROM forge.users u WHERE (($1::bool AND $7::text[] IS NULL) OR EXISTS
              (SELECT 1 FROM forge.user_branches ub WHERE ub.user_id=u.id AND {UserInScope}))
              AND ($3::text IS NULL OR (u.display_name||' '||u.email) ILIKE $3::text)
              AND ($4::timestamptz IS NULL OR (u.created_at, u.id) > ($4::timestamptz, $5::text))
            ORDER BY u.created_at,u.id LIMIT $6::int
            """,
            [allBranches, branchId, pattern, after is null ? null : JsTimestamp.Parse(after.CreatedAt), after?.Id, take, readableBranches?.ToArray()],
            r => new UserListItem(
                r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), r.GetString(4), r.GetBoolean(5), r.GetBoolean(6), Text(r, 7), Text(r, 8), r.GetInt32(9),
                JsTimestamp.Format(r.GetFieldValue<Instant>(10)), r.GetFieldValue<string[]>(11), r.IsDBNull(12) ? null : Format(r, 12)),
            ct);

    public async Task ReplaceBranchesAsync(string userId, IReadOnlyList<string> branchIds, CancellationToken ct)
    {
        var ids = branchIds.ToArray();
        await sql.ExecuteAsync("DELETE FROM forge.user_branches WHERE user_id=$1::text AND NOT (branch_id=ANY($2::text[]))", [userId, ids], ct).ConfigureAwait(false);
        await sql.ExecuteAsync(
                "INSERT INTO forge.user_branches (user_id,branch_id) SELECT $1::text,unnest($2::text[]) ON CONFLICT DO NOTHING", [userId, ids], ct)
            .ConfigureAwait(false);
        await sql.ExecuteAsync(
                "UPDATE forge.sessions SET active_branch_id=$3::text WHERE user_id=$1::text AND revoked_at IS NULL AND NOT (active_branch_id=ANY($2::text[]))",
                [userId, ids, ids[0]],
                ct)
            .ConfigureAwait(false);
        await sql.ExecuteAsync("UPDATE forge.users SET version=version+1 WHERE id=$1::text", [userId], ct).ConfigureAwait(false);
    }

    public Task UpdateProfileAsync(
        string userId, string displayName, string role, string securityStamp, string status, bool statusGiven, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.users SET display_name=$2::text,role=$3::text,status=$5::text,version=version+1,
              member_id=CASE WHEN $3::text='member' THEN member_id END,trainer_id=CASE WHEN $3::text='trainer' THEN trainer_id END,
              security_stamp=CASE WHEN role<>$3::text OR $6::bool THEN $4::text ELSE security_stamp END,
              failed_login_count=CASE WHEN $6::bool THEN 0 ELSE failed_login_count END,
              locked_until=CASE WHEN $6::bool THEN NULL ELSE locked_until END WHERE id=$1::text
            """,
            [userId, displayName, role, securityStamp, status, statusGiven],
            ct);

    public Task SetTrainerStatusAsync(string trainerId, string status, CancellationToken ct) =>
        sql.ExecuteAsync("UPDATE forge.trainers SET status=$2::text,version=version+1 WHERE id=$1::text AND status<>$2::text", [trainerId, status], ct);

    public Task BeginPasswordResetAsync(string userId, string operation, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.users SET auth_change_pending=true,must_change_password=true,auth_self_change=NULL,
              security_stamp=$2::text,version=version+1 WHERE id=$1::text
            """,
            [userId, operation],
            ct);

    public async Task<bool> PasswordResetPendingAsync(string userId, string operation, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                "SELECT 1 FROM forge.users WHERE id=$1::text AND security_stamp=$2::text AND auth_change_pending", [userId, operation], _ => 1, ct)
            .ConfigureAwait(false) == 1;

    public Task CompletePasswordResetAsync(string userId, string operation, CancellationToken ct) =>
        sql.ExecuteAsync(
            "UPDATE forge.users SET auth_change_pending=false,auth_password_version=$2::text,failed_login_count=0,locked_until=NULL WHERE id=$1::text",
            [userId, operation],
            ct);

    public async Task<Instant?> StartTemporaryPasswordAsync(string userId, CancellationToken ct)
    {
        var ready = await sql.QuerySingleAsync(
                """
                SELECT 1 FROM pg_attribute WHERE attrelid='forge.users'::regclass AND attname='temporary_password_expires_at'
                  AND NOT attisdropped
                """,
                [],
                _ => 1,
                ct)
            .ConfigureAwait(false) == 1;
        return ready
            ? await sql.QuerySingleAsync<Instant?>(
                    "UPDATE forge.users SET temporary_password_expires_at=now()+interval '72 hours' WHERE id=$1::text RETURNING temporary_password_expires_at",
                    [userId],
                    r => r.GetFieldValue<Instant>(0),
                    ct)
                .ConfigureAwait(false)
            : null;
    }

    public Task<IReadOnlyList<UserSessionItem>> SessionsAsync(string userId, CancellationToken ct) =>
        sql.QueryAsync(
            """
            SELECT left(id,8),id,created_at,last_seen_at,idle_expires_at,absolute_expires_at,client_summary
            FROM forge.sessions WHERE user_id=$1::text AND revoked_at IS NULL ORDER BY last_seen_at DESC
            """,
            [userId],
            r => new UserSessionItem(
                r.GetString(0), r.GetString(1), Format(r, 2), Format(r, 3), Format(r, 4), Format(r, 5), Text(r, 6)),
            ct);

    public Task<UserRecord?> CodeUserAsync(string email, bool signIn, CancellationToken ct) =>
        sql.QuerySingleAsync(
            $"""
            SELECT {UserColumns} FROM forge.users u WHERE lower(u.email)=$1::text AND u.status='active'
              AND (u.email_verified_at IS NOT NULL OR (NOT $2::bool AND u.last_login_at IS NOT NULL))
              AND (NOT u.auth_change_pending OR u.auth_self_change IS NOT NULL) AND (u.locked_until IS NULL OR u.locked_until<=now())
            """,
            [email, signIn],
            ReadUser,
            ct);

    public async Task<string> ProveEmailAsync(string userId, bool again, CancellationToken ct) =>
        (await sql.QuerySingleAsync(
                """
                UPDATE forge.users SET email_verified_at=CASE WHEN $2::bool THEN now() ELSE coalesce(email_verified_at,now()) END
                WHERE id=$1::text RETURNING email_verified_at
                """,
                [userId, again],
                r => Format(r, 0),
                ct)
            .ConfigureAwait(false))!;

    /// <summary>Read through the row, so that a database without the newest column still answers.</summary>
    public Task<ProfileRow?> ProfileAsync(string userId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            """
            SELECT display_name,email,version,last_login_at,(to_jsonb(u)->>'email_verified_at')::timestamptz FROM forge.users u WHERE id=$1::text
            """,
            [userId],
            r => new ProfileRow(r.GetString(0), r.GetString(1), r.GetInt32(2), r.IsDBNull(3) ? null : Format(r, 3), r.IsDBNull(4) ? null : Format(r, 4)),
            ct);

    public Task<IReadOnlyList<AccountSession>> OwnSessionsAsync(string userId, string currentId, CancellationToken ct) =>
        sql.QueryAsync(
            """
            SELECT id,id=$2::text,created_at,last_seen_at,client_summary FROM forge.sessions
            WHERE user_id=$1::text AND revoked_at IS NULL AND least(idle_expires_at,absolute_expires_at)>now()
            ORDER BY id=$2::text DESC,last_seen_at DESC LIMIT 50
            """,
            [userId, currentId],
            r => new AccountSession(r.GetString(0), r.GetBoolean(1), Format(r, 2), Format(r, 3), Text(r, 4)),
            ct);

    public async Task<IReadOnlyDictionary<string, string>> BranchNamesAsync(IReadOnlyList<string> branchIds, CancellationToken ct) =>
        (await sql.QueryAsync(
                "SELECT id,name FROM forge.branches WHERE id=ANY($1::text[])", [branchIds.ToArray()], r => (Id: r.GetString(0), Name: r.GetString(1)), ct)
            .ConfigureAwait(false))
        .ToDictionary(b => b.Id, b => b.Name, StringComparer.Ordinal);

    public Task<int?> LockVersionAsync(string userId, CancellationToken ct) =>
        sql.QuerySingleAsync<int?>("SELECT version FROM forge.users WHERE id=$1::text FOR UPDATE", [userId], r => r.GetInt32(0), ct);

    public Task RenameUserAsync(string userId, string displayName, CancellationToken ct) =>
        sql.ExecuteAsync("UPDATE forge.users SET display_name=$2::text,version=version+1 WHERE id=$1::text", [userId, displayName], ct);

    public Task<MfaStatus?> MfaStatusAsync(string userId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            """
            SELECT u.mfa_enabled, c.verified_at,
              (SELECT count(*)::int FROM forge.mfa_recovery_codes r WHERE r.user_id=u.id AND used_at IS NULL)
            FROM forge.users u LEFT JOIN forge.mfa_credentials c ON c.user_id=u.id WHERE u.id=$1::text
            """,
            [userId],
            r => new MfaStatus(r.GetBoolean(0), r.IsDBNull(1) ? null : Format(r, 1), r.GetInt32(2)),
            ct);

    public Task SaveMfaSecretAsync(string id, string userId, string envelope, CancellationToken ct) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.mfa_credentials (id,user_id,secret_base32,created_at)
            VALUES ($1::text,$2::text,$3::text,now()) ON CONFLICT(user_id) DO UPDATE
              SET secret_base32=excluded.secret_base32,created_at=excluded.created_at,verified_at=NULL
            """,
            [id, userId, envelope],
            ct);

    public Task<string?> UnverifiedMfaSecretAsync(string userId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            "SELECT secret_base32 FROM forge.mfa_credentials WHERE user_id=$1::text AND verified_at IS NULL FOR UPDATE", [userId], r => r.GetString(0), ct);

    public async Task EnableMfaAsync(string userId, IReadOnlyList<(string Id, string Hash)> recoveryCodes, CancellationToken ct)
    {
        await sql.ExecuteAsync("UPDATE forge.mfa_credentials SET verified_at=now() WHERE user_id=$1::text", [userId], ct).ConfigureAwait(false);
        await sql.ExecuteAsync("UPDATE forge.users SET mfa_enabled=true,version=version+1 WHERE id=$1::text", [userId], ct).ConfigureAwait(false);
        await sessions.EndAllAsync(userId, "mfa_enabled_rotation", ct).ConfigureAwait(false);
        await ReplaceRecoveryCodesAsync(userId, recoveryCodes, ct).ConfigureAwait(false);
    }

    public async Task ReplaceRecoveryCodesAsync(string userId, IReadOnlyList<(string Id, string Hash)> recoveryCodes, CancellationToken ct)
    {
        await sql.ExecuteAsync("DELETE FROM forge.mfa_recovery_codes WHERE user_id=$1::text", [userId], ct).ConfigureAwait(false);
        await sql.ExecuteAsync(
                """
                INSERT INTO forge.mfa_recovery_codes (id,user_id,code_hash,created_at)
                SELECT data.id,$1::text,data.code,now() FROM unnest($2::text[],$3::text[]) AS data(id,code)
                """,
                [userId, recoveryCodes.Select(c => c.Id).ToArray(), recoveryCodes.Select(c => c.Hash).ToArray()],
                ct)
            .ConfigureAwait(false);
    }

    public Task<ChallengeAccount?> ChallengeAsync(string tokenHash, string authSessionId, string authUserId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            $"""
            SELECT {UserColumns}, c.id, mc.secret_base32 FROM forge.users u
            JOIN forge.mfa_challenges c ON c.user_id=u.id JOIN forge.mfa_credentials mc ON mc.user_id=u.id
            WHERE c.token_hash=$1::text AND c.auth_session_id=$2::uuid AND u.auth_user_id=$3::uuid AND u.status='active'
              AND u.mfa_enabled AND NOT u.auth_change_pending AND mc.verified_at IS NOT NULL
              AND (u.locked_until IS NULL OR u.locked_until <= now())
              AND c.consumed_at IS NULL AND c.expires_at > now() FOR UPDATE OF u, c, mc
            """,
            [tokenHash, authSessionId, authUserId],
            r => new ChallengeAccount(ReadUser(r), r.GetString(13), r.GetString(14)),
            ct);

    public async Task<bool> UseRecoveryCodeAsync(string userId, string codeHash, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                "UPDATE forge.mfa_recovery_codes SET used_at=now() WHERE user_id=$1::text AND code_hash=$2::text AND used_at IS NULL RETURNING id",
                [userId, codeHash],
                r => r.GetString(0),
                ct)
            .ConfigureAwait(false) is not null;

    public Task ConsumeChallengeAsync(string challengeId, CancellationToken ct) =>
        sql.ExecuteAsync("UPDATE forge.mfa_challenges SET consumed_at=now() WHERE id=$1::text", [challengeId], ct);

    public async Task<bool> TotpReplayedAsync(string userId, long totpStep, CancellationToken ct) =>
        await sql.QuerySingleAsync(
                """
                SELECT id FROM forge.audit_events
                WHERE entity_type='user' AND entity_id=$1::text AND action='auth.mfa_verified'
                  AND occurred_at > now() - interval '120 seconds'
                  AND (metadata->>'totpStep') ~ '^[0-9]+$'
                  AND (metadata->>'totpStep')::bigint >= $2::bigint
                LIMIT 1
                """,
                [userId, totpStep],
                r => r.GetString(0),
                ct)
            .ConfigureAwait(false) is not null;

    public Task<UserRecord?> BranchUserAsync(string userId, string branchId, CancellationToken ct) =>
        sql.QuerySingleAsync(
            $"SELECT {UserColumns} FROM forge.users u JOIN forge.user_branches b ON b.user_id=u.id WHERE u.id=$1::text AND b.branch_id=$2::text FOR UPDATE OF u",
            [userId, branchId],
            ReadUser,
            ct);

    public async Task RemoveMfaAsync(string userId, string reason, CancellationToken ct)
    {
        await sql.ExecuteAsync("UPDATE forge.users SET mfa_enabled=false,version=version+1 WHERE id=$1::text", [userId], ct).ConfigureAwait(false);
        await sql.ExecuteAsync("DELETE FROM forge.mfa_credentials WHERE user_id=$1::text", [userId], ct).ConfigureAwait(false);
        await sql.ExecuteAsync("DELETE FROM forge.mfa_recovery_codes WHERE user_id=$1::text", [userId], ct).ConfigureAwait(false);
        await sessions.EndAllAsync(userId, reason, ct).ConfigureAwait(false);
    }

    private static UserRecord ReadUser(DbDataReader r) => new(
        r.GetString(0), r.GetString(1), r.GetString(2), Text(r, 3), r.GetString(4), r.GetBoolean(5), r.GetBoolean(6), r.GetString(7), r.GetBoolean(8), Text(r, 9),
        Text(r, 10), Moment(r, 11), Moment(r, 12));

    private static Instant? Moment(DbDataReader r, int i) => r.IsDBNull(i) ? null : r.GetFieldValue<Instant>(i);

    private static string? Text(DbDataReader r, int i) => r.IsDBNull(i) ? null : r.GetString(i);

    private static string Format(DbDataReader r, int i) => JsTimestamp.Format(r.GetFieldValue<Instant>(i));
}
