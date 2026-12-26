using System.Data.Common;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security.Supabase;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identity;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Options;
using NodaTime;
using Npgsql;

namespace Forge.Infrastructure.Security;

/// <summary>
/// Port of <c>authenticate()</c> (identity/session.ts). Resolves <c>forge_session</c> to an
/// <see cref="AuthenticatedSession"/> with the same SQL: active user, not revoked, idle and absolute expiry,
/// active-branch resolution, and the sliding idle refresh throttled to once per 60 s.
/// While <c>Forge:Supabase:RequireAuthBinding</c> is on, the Supabase Auth session must match as well.
/// Invalid sessions clear the cookie, exactly like the BFF.
/// </summary>
public sealed class SessionAuthenticator(
    ForgeDbContext db,
    SupabaseAuthBridge supabase,
    ForgeCookies cookies,
    IOptions<ForgeOptions> options)
{
    private const string SelectColumns = """
        SELECT s.id, u.id AS user_id, u.role, b.id AS branch_id, b.name AS branch_name,
          u.display_name, u.email, u.must_change_password,
          u.member_id, u.trainer_id, u.auth_user_id,
          s.auth_session_id, s.absolute_expires_at,
          b.currency AS branch_currency, b.time_zone AS branch_time_zone, b.closed AS branch_closed
        """;

    private const string FromAndJoins = """
        FROM forge.sessions s
        JOIN forge.users u ON u.id=s.user_id
        JOIN LATERAL (
          SELECT b.id, b.name, b.currency, b.time_zone,
            EXISTS(SELECT 1 FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure') AS closed
          FROM forge.branches b JOIN forge.user_branches ub ON ub.branch_id=b.id
          WHERE ub.user_id=u.id
          ORDER BY (b.id=s.active_branch_id) DESC NULLS LAST, closed, b.is_default DESC, b.created_at, b.id LIMIT 1
        ) b ON true
        """;

    private const string ActiveConditions = """
        s.revoked_at IS NULL
          AND s.idle_expires_at > now() AND s.absolute_expires_at > now()
          AND u.status='active' AND NOT u.auth_change_pending
        """;

    private const string Touch = """
        touched AS (
          UPDATE forge.sessions s
          SET last_seen_at=now(), idle_expires_at=least(s.absolute_expires_at,now()+make_interval(secs=>@idle))
          FROM valid v
          WHERE s.id=v.id AND s.revoked_at IS NULL AND s.last_seen_at <= now()-interval '60 seconds'
        )
        SELECT * FROM valid
        """;

    private static readonly string BoundSql =
        $"WITH valid AS ({SelectColumns} {FromAndJoins} WHERE s.id=@id AND u.auth_user_id=@auth_user AND s.auth_session_id=@auth_session AND {ActiveConditions}), {Touch}";

    private static readonly string UnboundSql =
        $"WITH valid AS ({SelectColumns} {FromAndJoins} WHERE s.id=@id AND {ActiveConditions}), {Touch}";

    /// <summary>True when the raw cookie has the shape the BFF issues (<c>hasValidSessionCookie</c>).</summary>
    public static bool HasValidShape(string? raw) => raw is not null && CsrfProtector.TokenPattern().IsMatch(raw);

    /// <summary>Authenticates the request's <c>forge_session</c> cookie; returns null (and clears the cookie) when invalid.</summary>
    public async Task<AuthenticatedSession?> AuthenticateAsync(HttpContext context, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(context);
        var raw = context.Request.Cookies[ForgeCookies.Session];
        if (!HasValidShape(raw))
        {
            return null;
        }

        SupabaseClaims? claims = null;
        if (options.Value.Supabase.RequireAuthBinding)
        {
            claims = await supabase.VerifyAsync(context, cancellationToken).ConfigureAwait(false);
            if (claims is null)
            {
                cookies.Delete(context, ForgeCookies.Session);
                return null;
            }
        }

        var session = await LoadAsync(AppSecret.Hash(raw!), claims, cancellationToken).ConfigureAwait(false);
        if (session is null)
        {
            cookies.Delete(context, ForgeCookies.Session);
        }

        return session;
    }

    /// <summary>Re-validates a session by row id (used for JWT-authenticated requests). No Supabase binding.</summary>
    public Task<AuthenticatedSession?> LoadByIdAsync(string sessionId, CancellationToken cancellationToken) =>
        LoadAsync(sessionId, claims: null, cancellationToken);

    private async Task<AuthenticatedSession?> LoadAsync(string sessionId, SupabaseClaims? claims, CancellationToken ct)
    {
        var connection = db.Database.GetDbConnection();
        if (connection.State != System.Data.ConnectionState.Open)
        {
            await db.Database.OpenConnectionAsync(ct).ConfigureAwait(false);
        }

        await using DbCommand command = connection.CreateCommand();
        command.CommandText = claims is null ? UnboundSql : BoundSql;
        command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
        command.Parameters.Add(new NpgsqlParameter("id", sessionId));
        command.Parameters.Add(new NpgsqlParameter("idle", options.Value.Session.IdleMinutes * 60d));
        if (claims is not null)
        {
            command.Parameters.Add(new NpgsqlParameter("auth_user", claims.AuthUserId));
            command.Parameters.Add(new NpgsqlParameter("auth_session", claims.AuthSessionId));
        }

        await using var reader = await command.ExecuteReaderAsync(ct).ConfigureAwait(false);
        if (!await reader.ReadAsync(ct).ConfigureAwait(false))
        {
            return null;
        }

        var role = reader.GetString(2);
        if (!Roles.IsKnown(role))
        {
            return null;
        }

        return new AuthenticatedSession(
            Id: reader.GetString(0),
            UserId: reader.GetString(1),
            Role: role,
            BranchId: reader.GetString(3),
            BranchName: reader.GetString(4),
            BranchCurrency: reader.GetString(13),
            BranchTimeZone: reader.GetString(14),
            BranchClosed: reader.GetBoolean(15),
            DisplayName: reader.GetString(5),
            Email: reader.GetString(6),
            ExpiresAt: reader.GetFieldValue<Instant>(12),
            MustChangePassword: reader.GetBoolean(7),
            MemberId: reader.IsDBNull(8) ? null : reader.GetString(8),
            TrainerId: reader.IsDBNull(9) ? null : reader.GetString(9),
            AuthUserId: reader.IsDBNull(10) ? null : reader.GetGuid(10),
            AuthSessionId: reader.IsDBNull(11) ? null : reader.GetGuid(11));
    }
}
