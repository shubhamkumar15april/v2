using System.Diagnostics;
using System.Security.Cryptography;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using Microsoft.Extensions.Logging;
using NodaTime;

namespace Forge.Infrastructure.Outbound;

/// <summary>
/// The part of services/door-access.ts that follows a save (in the API through <see cref="DoorWorkQueue"/>): pushes a member's current access window to every mapped,
/// non-revoked device (or removes the device user when the member no longer has active access), recording the outcome
/// on each mapping. What a device does not answer in time is left marked for the job <c>forge-door-access</c>.
/// </summary>
internal sealed partial class MemberBiometricSync(
    ISqlExecutor sql,
    IBranchDirectory branches,
    IMemberAccessStatusReader accessStatuses,
    ConnectorSecretProtector secrets,
    IdmsClient idms,
    IClock clock,
    ILogger<MemberBiometricSync> logger) : IMemberBiometricSync
{
    /// <summary>The longest one member's doors may take.</summary>
    private static readonly TimeSpan LongestTry = TimeSpan.FromSeconds(4);

    /// <summary>Below this there is no point in starting another call.</summary>
    private static readonly TimeSpan LeastWait = TimeSpan.FromMilliseconds(500);

    private const string ConnectorSql =
        "SELECT base_url, api_key_ciphertext, allow_lan_http, enabled FROM forge.biometric_connectors WHERE branch_id=$1";

    private const string MappingsSql = """
        SELECT mp.id, mp.device_serial, mp.external_user_id, mp.card_number
        FROM forge.biometric_member_mappings mp
        JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
        WHERE mp.branch_id = $1 AND mp.member_id = $2 AND d.revoked_at IS NULL
        """;

    private const string MemberSql = """
        SELECT m.member_code, m.first_name, m.last_name, m.status, ms.start_date::text, ms.end_date::text
        FROM forge.members m
        LEFT JOIN LATERAL (
          SELECT start_date, end_date + g.days AS end_date FROM forge.memberships
          CROSS JOIN (SELECT greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st WHERE st.branch_id = $1 AND st.key = 'policies'), 0), 0) AS days) g
          WHERE branch_id = $1 AND member_id = m.id AND status = 'active' AND start_date <= $3::date AND end_date + g.days >= $3::date
          AND NOT EXISTS (SELECT 1 FROM forge.member_suspensions sp WHERE sp.branch_id = $1 AND sp.member_id = m.id AND sp.lifted_at IS NULL)
          ORDER BY end_date DESC LIMIT 1
        ) ms ON true
        WHERE m.branch_id = $1 AND m.id = $2
        """;

    public async Task SyncBestEffortAsync(string memberId, CancellationToken cancellationToken)
    {
        try
        {
            var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
            if (await ConnectionAsync(branch.Id, cancellationToken).ConfigureAwait(false) is not { } connection)
            {
                return;
            }

            var mappings = await sql.QueryAsync(
                MappingsSql,
                [branch.Id, memberId],
                row => (Id: row.GetString(0), Serial: row.GetString(1), UserId: row.GetString(2), Card: row.IsDBNull(3) ? null : row.GetString(3)),
                cancellationToken).ConfigureAwait(false);
            if (mappings.Count == 0)
            {
                return;
            }

            var state = await StateAsync(branch, memberId, cancellationToken).ConfigureAwait(false);
            var started = Stopwatch.GetTimestamp();
            for (var index = 0; index < mappings.Count; index++)
            {
                var left = LongestTry - Stopwatch.GetElapsedTime(started);
                if (left < LeastWait)
                {
                    await sql.ExecuteAsync(
                        "UPDATE forge.biometric_member_mappings SET sync_status='pending', updated_at=now() WHERE id=ANY($1::text[])",
                        [mappings.Skip(index).Select(m => m.Id).ToArray()],
                        cancellationToken).ConfigureAwait(false);
                    return;
                }

                var mapping = mappings[index];
                await SyncMappingAsync(connection with { Timeout = left }, state, mapping.Id, mapping.Serial, mapping.UserId, mapping.Card, cancellationToken).ConfigureAwait(false);
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LogSyncFailed(logger, ex);
        }
    }

    public async Task QueueRemovalsAsync(string branchId, IReadOnlyList<BiometricDeviceUser> users, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(users);
        if (users.Count == 0)
        {
            return;
        }

        await sql.ExecuteAsync(
            """
            INSERT INTO forge.biometric_user_removals (branch_id, device_serial, external_user_id, next_attempt_at, created_at)
            SELECT $1, u.device_serial, u.external_user_id, now(), now()
            FROM unnest($2::text[], $3::text[]) AS u(device_serial, external_user_id)
            ON CONFLICT (branch_id, device_serial, external_user_id) DO UPDATE SET next_attempt_at = excluded.next_attempt_at
            """,
            [branchId, users.Select(u => u.DeviceSerial).ToArray(), users.Select(u => u.ExternalUserId).ToArray()],
            cancellationToken).ConfigureAwait(false);
    }

    public async Task DeleteBestEffortAsync(IReadOnlyList<BiometricDeviceUser> users, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(users);
        if (users.Count == 0)
        {
            return;
        }

        try
        {
            var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
            if (await ConnectionAsync(branch.Id, cancellationToken).ConfigureAwait(false) is not { } connection)
            {
                return;
            }

            var started = Stopwatch.GetTimestamp();
            foreach (var user in users)
            {
                var left = LongestTry - Stopwatch.GetElapsedTime(started);
                if (left < LeastWait)
                {
                    return;
                }

                try
                {
                    await idms.DeleteUserAsync(connection with { Timeout = left }, user.ExternalUserId, user.DeviceSerial, cancellationToken)
                        .ConfigureAwait(false);
                }
                catch (ForgeProblemException)
                {
                    // Kept on the list: a verified deletion must not fail after its commit.
                    continue;
                }

                await sql.ExecuteAsync(
                    "DELETE FROM forge.biometric_user_removals WHERE branch_id=$1 AND device_serial=$2 AND external_user_id=$3",
                    [branch.Id, user.DeviceSerial, user.ExternalUserId],
                    cancellationToken).ConfigureAwait(false);
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LogSyncFailed(logger, ex);
        }
    }

    private async Task<IdmsConnection?> ConnectionAsync(string branchId, CancellationToken ct)
    {
        var row = await sql.QuerySingleAsync(
            ConnectorSql,
            [branchId],
            r => (BaseUrl: r.GetString(0), Cipher: r.GetString(1), AllowLan: r.GetBoolean(2), Enabled: r.GetBoolean(3)),
            ct).ConfigureAwait(false);
        if (row == default || !row.Enabled)
        {
            return null;
        }

        try
        {
            return new IdmsConnection(row.BaseUrl, secrets.Unprotect(row.Cipher, $"biometric:{branchId}"), row.AllowLan);
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    private async Task<MemberDeviceState> StateAsync(BranchInfo branch, string memberId, CancellationToken ct)
    {
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var row = await sql.QuerySingleAsync(
            MemberSql,
            [branch.Id, memberId, today],
            r => new
            {
                Code = r.GetString(0),
                First = r.GetString(1),
                Last = r.GetString(2),
                Status = r.GetString(3),
                Start = r.IsDBNull(4) ? null : r.GetString(4),
                End = r.IsDBNull(5) ? null : r.GetString(5),
            },
            ct).ConfigureAwait(false) ?? throw Problem.Missing("Member not found.");
        var access = await accessStatuses.GetAsync(branch.Id, [memberId], GymCalendar.ParseDate(today), ct).ConfigureAwait(false);
        var eligible = row.Status == "active" && access.GetValueOrDefault(memberId) == "active" && row.Start is not null && row.End is not null;
        Instant? from = eligible ? GymCalendar.BranchLocalToUtc(branch.TimeZone, row.Start!, "00:00:00") : null;
        Instant? to = eligible ? GymCalendar.BranchLocalToUtc(branch.TimeZone, row.End!, "23:59:59") : null;
        var fullName = $"{row.First} {row.Last}".Trim();
        return new MemberDeviceState(
            eligible,
            fullName.Length > 64 ? fullName[..64] : fullName,
            row.Code,
            from,
            to,
            from is { } f ? GymCalendar.FormatBranchLocalDateTime(branch.TimeZone, f) : null,
            to is { } t ? GymCalendar.FormatBranchLocalDateTime(branch.TimeZone, t) : null);
    }

    private async Task SyncMappingAsync(
        IdmsConnection connection, MemberDeviceState state, string mappingId, string serial, string userId, string? card, CancellationToken ct)
    {
        var now = clock.GetCurrentInstant();
        try
        {
            if (state.Eligible)
            {
                await idms.AddUserAsync(
                    connection,
                    userId,
                    state.Name.Length > 0 ? state.Name : state.MemberCode,
                    serial,
                    state.FromLocal,
                    state.ToLocal,
                    card,
                    ct).ConfigureAwait(false);
                await sql.ExecuteAsync(
                    """
                    UPDATE forge.biometric_member_mappings
                    SET access_from=$2, access_to=$3, sync_status='synced', last_synced_at=$4, last_error=NULL, updated_at=$4
                    WHERE id=$1
                    """,
                    [mappingId, state.FromUtc, state.ToUtc, now],
                    ct).ConfigureAwait(false);
            }
            else
            {
                await idms.DeleteUserAsync(connection, userId, serial, ct).ConfigureAwait(false);
                await sql.ExecuteAsync(
                    """
                    UPDATE forge.biometric_member_mappings
                    SET access_from=NULL, access_to=NULL, sync_status='suspended', last_synced_at=$2, last_error=NULL, updated_at=$2
                    WHERE id=$1
                    """,
                    [mappingId, now],
                    ct).ConfigureAwait(false);
            }
        }
        catch (ForgeProblemException ex)
        {
            await MarkFailedAsync(mappingId, OutboundGuard.Redact(ex.Message, [connection.ApiKey]), now, ct).ConfigureAwait(false);
        }
    }

    private Task<int> MarkFailedAsync(string mappingId, string error, Instant now, CancellationToken ct) =>
        sql.ExecuteAsync(
            "UPDATE forge.biometric_member_mappings SET sync_status='failed', last_error=$2, updated_at=$3 WHERE id=$1",
            [mappingId, error, now],
            ct);

    [LoggerMessage(Level = LogLevel.Warning, Message = "Best-effort biometric device sync failed.")]
    private static partial void LogSyncFailed(ILogger logger, Exception exception);

    private sealed record MemberDeviceState(
        bool Eligible, string Name, string MemberCode, Instant? FromUtc, Instant? ToUtc, string? FromLocal, string? ToLocal);
}
