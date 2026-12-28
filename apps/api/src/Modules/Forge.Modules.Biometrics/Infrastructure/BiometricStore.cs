using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Biometrics.Application;
using NodaTime;

namespace Forge.Modules.Biometrics.Infrastructure;

/// <summary>SQL from biometrics.ts with explicit parameter casts; <c>member_access_status</c> is computed in C# by the caller.</summary>
internal sealed class BiometricStore(ISqlExecutor sql) : IBiometricStore
{
    private const string MappingSelect = """
        SELECT mp.id, mp.member_id, m.member_code, trim(m.first_name || ' ' || m.last_name), m.status,
               mp.device_serial, d.device_name, d.revoked_at, mp.external_user_id, mp.card_number,
               mp.access_from, mp.access_to, mp.sync_status, mp.last_synced_at, mp.last_error, mp.updated_at
        FROM forge.biometric_member_mappings mp
        JOIN forge.members m ON m.id = mp.member_id
        LEFT JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
        """;

    public Task<ConnectorRow?> ConnectorAsync(string branchId, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT provider, base_url, api_key_ciphertext, api_key_mask, allow_lan_http, enabled, last_tested_at, last_error, version, updated_at
            FROM forge.biometric_connectors WHERE branch_id=$1
            """ + (forUpdate ? " FOR UPDATE" : string.Empty),
            [branchId],
            row => new ConnectorRow(
                row.GetString(0),
                row.GetString(1),
                row.GetString(2),
                row.GetString(3),
                row.GetBoolean(4),
                row.GetBoolean(5),
                JsTimestamp.Format(OptionalInstant(row, 6)),
                Text(row, 7),
                row.GetInt32(8),
                JsTimestamp.Format(row.GetFieldValue<Instant>(9))),
            cancellationToken);

    public Task UpsertConnectorAsync(ConnectorWrite write, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(write);
        return sql.ExecuteAsync(
            """
            INSERT INTO forge.biometric_connectors
              (branch_id, provider, base_url, api_key_ciphertext, api_key_mask, allow_lan_http, enabled,
               last_error, version, updated_by, updated_at, created_at)
            VALUES ($1, 'timewatch_idms', $2, $3, $4, $5, $6, NULL, $7, $8, now(), now())
            ON CONFLICT (branch_id) DO UPDATE SET
              base_url = excluded.base_url,
              api_key_ciphertext = excluded.api_key_ciphertext,
              api_key_mask = excluded.api_key_mask,
              allow_lan_http = excluded.allow_lan_http,
              enabled = excluded.enabled,
              last_tested_at = CASE WHEN biometric_connectors.base_url = excluded.base_url
                AND biometric_connectors.api_key_ciphertext = excluded.api_key_ciphertext
                THEN biometric_connectors.last_tested_at END,
              last_error = NULL,
              version = biometric_connectors.version + 1,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at
            """,
            [write.BranchId, write.BaseUrl, write.Ciphertext, write.Mask, write.AllowLanHttp, write.Enabled, write.NextVersion, write.UpdatedBy],
            cancellationToken);
    }

    public Task TouchConnectorAsync(string branchId, Instant testedAt, string? lastError, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.biometric_connectors SET last_tested_at=$2, last_error=$3::text WHERE branch_id=$1",
            [branchId, testedAt, lastError],
            cancellationToken);

    public Task<IReadOnlyList<BiometricDeviceItem>> DevicesAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT id, vendor_device_id, serial_number, device_name, device_ip, status, user_count, face_count, finger_count,
                   last_connected_at, last_log_at, last_synced_at, revoked_at, version
            FROM forge.biometric_devices WHERE branch_id=$1 ORDER BY device_name, serial_number
            """,
            [branchId],
            row => new BiometricDeviceItem(
                row.GetString(0),
                row.IsDBNull(1) ? null : row.GetInt32(1),
                row.GetString(2),
                row.GetString(3),
                Text(row, 4),
                row.GetString(5),
                row.GetInt32(6),
                row.GetInt32(7),
                row.GetInt32(8),
                Text(row, 9),
                Text(row, 10),
                JsTimestamp.Format(row.GetFieldValue<Instant>(11)),
                JsTimestamp.Format(OptionalInstant(row, 12)),
                row.GetInt32(13)),
            cancellationToken);

    /// <summary>One statement for the whole device list (the BFF ran one upsert per device; later duplicates win the same way).</summary>
    public Task UpsertDevicesAsync(string branchId, IReadOnlyList<DeviceWrite> devices, Instant syncedAt, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(devices);
        var unique = devices.GroupBy(d => d.SerialNumber, StringComparer.Ordinal).Select(g => g.Last()).ToList();
        if (unique.Count == 0)
        {
            return Task.CompletedTask;
        }

        return sql.ExecuteAsync(
            """
            INSERT INTO forge.biometric_devices
              (id, branch_id, vendor_device_id, serial_number, device_name, device_ip, status,
               user_count, face_count, finger_count, last_connected_at, last_log_at, last_synced_at, version, created_at)
            SELECT k.id, $1, k.vendor, k.serial, k.name, k.ip, k.status, k.users, k.faces, k.fingers, k.connected, k.log, $13, 1, $13
            FROM unnest($2::text[], $3::int[], $4::text[], $5::text[], $6::text[], $7::text[], $8::int[], $9::int[], $10::int[], $11::text[], $12::text[])
              AS k(id, vendor, serial, name, ip, status, users, faces, fingers, connected, log)
            ON CONFLICT (branch_id, serial_number) DO UPDATE SET
              vendor_device_id = excluded.vendor_device_id,
              device_name = excluded.device_name,
              device_ip = excluded.device_ip,
              status = CASE WHEN biometric_devices.revoked_at IS NULL THEN excluded.status ELSE 'Revoked' END,
              user_count = excluded.user_count,
              face_count = excluded.face_count,
              finger_count = excluded.finger_count,
              last_connected_at = excluded.last_connected_at,
              last_log_at = excluded.last_log_at,
              last_synced_at = excluded.last_synced_at,
              version = biometric_devices.version + 1
            """,
            [
                branchId,
                unique.Select(d => d.Id).ToArray(),
                unique.Select(d => d.VendorDeviceId).ToArray(),
                unique.Select(d => d.SerialNumber).ToArray(),
                unique.Select(d => d.DeviceName).ToArray(),
                unique.Select(d => d.DeviceIp).ToArray(),
                unique.Select(d => d.Status).ToArray(),
                unique.Select(d => d.UserCount).ToArray(),
                unique.Select(d => d.FaceCount).ToArray(),
                unique.Select(d => d.FingerCount).ToArray(),
                unique.Select(d => d.LastConnectedAt).ToArray(),
                unique.Select(d => d.LastLogAt).ToArray(),
                syncedAt,
            ],
            cancellationToken);
    }

    public Task<DeviceRow?> DeviceAsync(string branchId, string serial, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT id, revoked_at IS NOT NULL FROM forge.biometric_devices WHERE branch_id=$1 AND serial_number=$2"
            + (forUpdate ? " FOR UPDATE" : string.Empty),
            [branchId, serial],
            row => new DeviceRow(row.GetString(0), row.GetBoolean(1)),
            cancellationToken);

    public async Task<IReadOnlySet<string>> RevokedSerialsAsync(string branchId, CancellationToken cancellationToken) =>
        (await sql.QueryAsync(
            "SELECT serial_number FROM forge.biometric_devices WHERE branch_id=$1 AND revoked_at IS NOT NULL",
            [branchId],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false)).ToHashSet(StringComparer.Ordinal);

    public Task SetDeviceRevokedAsync(string deviceId, bool revoked, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            revoked
                ? "UPDATE forge.biometric_devices SET revoked_at=now(), status='Revoked', version=version+1 WHERE id=$1"
                : "UPDATE forge.biometric_devices SET revoked_at=NULL, status='Online', version=version+1 WHERE id=$1",
            [deviceId],
            cancellationToken);

    public Task RevokeMappingsAsync(string branchId, string serial, string reason, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.biometric_member_mappings
            SET sync_status='revoked', last_error=$3, updated_at=now()
            WHERE branch_id=$1 AND device_serial=$2
            """,
            [branchId, serial, reason],
            cancellationToken);

    public Task ReinstateMappingsAsync(string branchId, string serial, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.biometric_member_mappings
            SET sync_status='pending', last_error=NULL, updated_at=now()
            WHERE branch_id=$1 AND device_serial=$2 AND sync_status='revoked'
            """,
            [branchId, serial],
            cancellationToken);

    // Sorted by milliseconds, the precision of the cursor: bulk updates give many rows the same microsecond timestamp.
    public Task<IReadOnlyList<BiometricMappingItem>> MappingsAsync(
        BiometricMappingFilter filter, BiometricMappingCursor? after, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            MappingSelect + """

            WHERE mp.branch_id = $1
              AND ($2::text IS NULL OR mp.device_serial = $2)
              AND ($3::text IS NULL OR mp.member_id = $3)
              AND ($4::text IS NULL OR mp.sync_status = $4)
              AND ($5::text IS NULL OR (m.first_name || ' ' || m.last_name || ' ' || m.member_code || ' ' || mp.external_user_id) ILIKE $5)
              AND ($6::timestamptz IS NULL OR date_trunc('milliseconds', mp.updated_at) < $6::timestamptz
                OR (date_trunc('milliseconds', mp.updated_at) = $6::timestamptz AND mp.id > $7::text))
            ORDER BY date_trunc('milliseconds', mp.updated_at) DESC, mp.id
            LIMIT $8
            """,
            [filter.BranchId, filter.Serial, filter.MemberId, filter.Status, filter.Pattern, after?.UpdatedAt, after?.Id, take],
            ReadMapping,
            cancellationToken);

    public Task<BiometricMappingItem?> MappingAsync(string branchId, string mappingId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(MappingSelect + "\nWHERE mp.branch_id = $1 AND mp.id = $2", [branchId, mappingId], ReadMapping, cancellationToken);

    public Task<MemberDeviceRow?> MemberDeviceStateAsync(string branchId, string memberId, string today, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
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
            """,
            [branchId, memberId, today],
            row => new MemberDeviceRow(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), Text(row, 4), Text(row, 5)),
            cancellationToken);

    public async Task<bool> DeviceUserTakenAsync(string branchId, string serial, string externalUserId, string memberId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            SELECT member_id FROM forge.biometric_member_mappings
            WHERE branch_id=$1 AND device_serial=$2 AND external_user_id=$3 AND member_id<>$4
            """,
            [branchId, serial, externalUserId, memberId],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false) is not null;

    public async Task<string> UpsertMappingAsync(
        string id, string branchId, string memberId, string serial, string externalUserId, string? cardNumber, Instant now, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            """
            INSERT INTO forge.biometric_member_mappings
              (id, branch_id, member_id, device_serial, external_user_id, card_number, sync_status, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6::text, 'pending', $7, $7)
            ON CONFLICT (branch_id, member_id, device_serial) DO UPDATE SET
              external_user_id = excluded.external_user_id,
              card_number = excluded.card_number,
              sync_status = 'pending',
              last_error = NULL,
              updated_at = excluded.updated_at
            RETURNING id
            """,
            [id, branchId, memberId, serial, externalUserId, cardNumber, now],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false))!;

    public Task LockMembersAsync(string branchId, IReadOnlyList<string> memberIds, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "SELECT id FROM forge.members WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE",
            [branchId, memberIds.ToArray()],
            cancellationToken);

    public Task<IReadOnlyList<string>> SuspendedMembersAsync(string branchId, IReadOnlyList<string> memberIds, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            "SELECT member_id FROM forge.member_suspensions WHERE branch_id=$1 AND member_id=ANY($2::text[]) AND lifted_at IS NULL",
            [branchId, memberIds.ToArray()],
            row => row.GetString(0),
            cancellationToken);

    public async Task<IReadOnlySet<(string Serial, string User, string Time)>> StoredPunchesAsync(
        string branchId, IReadOnlyList<string> serials, IReadOnlyList<string> users, IReadOnlyList<string> times, CancellationToken cancellationToken) =>
        (await sql.QueryAsync(
            """
            SELECT e.device_serial AS s, e.external_user_id AS u, e.punch_time_raw AS t
            FROM unnest($2::text[], $3::text[], $4::text[]) AS k(s, u, t)
            JOIN forge.biometric_punch_events e
              ON e.branch_id=$1 AND e.device_serial=k.s AND e.external_user_id=k.u AND e.punch_time_raw=k.t
            """,
            [branchId, serials.ToArray(), users.ToArray(), times.ToArray()],
            row => (row.GetString(0), row.GetString(1), row.GetString(2)),
            cancellationToken).ConfigureAwait(false)).ToHashSet();

    public Task<IReadOnlyList<BranchInfo>> BranchesWithGatewayAsync(CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT b.id,b.name,b.time_zone,b.currency,b.default_country_code,b.financial_year_start_month,b.is_default,b.version
            FROM forge.branches b JOIN forge.biometric_connectors c ON c.branch_id=b.id AND c.enabled
            WHERE NOT EXISTS (SELECT 1 FROM forge.settings s WHERE s.branch_id=b.id AND s.key='closure')
            ORDER BY b.id
            """,
            [],
            row => new BranchInfo(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetBoolean(6), row.GetInt32(7)),
            cancellationToken);

    public Task<IReadOnlyList<BiometricDeviceUser>> OtherDeviceUsersAsync(
        string branchId, string serial, string memberId, string externalUserId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT device_serial, external_user_id FROM forge.biometric_member_mappings
            WHERE branch_id=$1 AND device_serial=$2 AND member_id=$3 AND external_user_id<>$4
            """,
            [branchId, serial, memberId, externalUserId],
            row => new BiometricDeviceUser(row.GetString(0), row.GetString(1)),
            cancellationToken);

    public Task<IReadOnlyList<BranchInfo>> BranchesWithDoorsAsync(CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT b.id,b.name,b.time_zone,b.currency,b.default_country_code,b.financial_year_start_month,b.is_default,b.version
            FROM forge.branches b JOIN forge.biometric_connectors c ON c.branch_id=b.id AND c.enabled
            ORDER BY b.id
            """,
            [],
            row => new BranchInfo(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetInt32(5), row.GetBoolean(6), row.GetInt32(7)),
            cancellationToken);

    public async Task<IReadOnlyList<BiometricDeviceUser>> DueRemovalsAsync(string branchId, int limit, CancellationToken cancellationToken)
    {
        // The device user belongs to somebody again: the mapping decides from now on.
        await sql.ExecuteAsync(
            """
            DELETE FROM forge.biometric_user_removals r USING forge.biometric_member_mappings mp
            WHERE r.branch_id=$1 AND mp.branch_id=r.branch_id AND mp.device_serial=r.device_serial AND mp.external_user_id=r.external_user_id
            """,
            [branchId],
            cancellationToken).ConfigureAwait(false);
        return await sql.QueryAsync(
            """
            SELECT device_serial, external_user_id FROM forge.biometric_user_removals
            WHERE branch_id=$1 AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT $2
            """,
            [branchId, limit],
            row => new BiometricDeviceUser(row.GetString(0), row.GetString(1)),
            cancellationToken).ConfigureAwait(false);
    }

    public Task CompleteRemovalAsync(string branchId, BiometricDeviceUser user, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "DELETE FROM forge.biometric_user_removals WHERE branch_id=$1 AND device_serial=$2 AND external_user_id=$3",
            [branchId, user.DeviceSerial, user.ExternalUserId],
            cancellationToken);

    /// <summary>Waits longer after each refusal, up to a day.</summary>
    public Task PostponeRemovalAsync(string branchId, BiometricDeviceUser user, string reason, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.biometric_user_removals SET attempts = attempts + 1, last_error = $4,
              next_attempt_at = now() + least(attempts * attempts, 288) * interval '5 minutes'
            WHERE branch_id=$1 AND device_serial=$2 AND external_user_id=$3
            """,
            [branchId, user.DeviceSerial, user.ExternalUserId, reason],
            cancellationToken);

    /// <summary>
    /// Mappings a save could not finish, and devices that no longer match the records although nobody marked them: a
    /// freeze, cancellation or renewal that started today. A membership that simply ran out needs no call, since the
    /// device has its last day (and keeps the fingerprint for when the member renews).
    /// </summary>
    public Task<IReadOnlyList<MappingTarget>> OutdatedMappingsAsync(
        string branchId, string today, string timeZone, int limit, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            WITH grace AS MATERIALIZED (
              SELECT greatest(coalesce((SELECT (st.value->>'graceDays')::int FROM forge.settings st
                WHERE st.branch_id=$1 AND st.key='policies'), 0), 0) AS days)
            SELECT mp.id, mp.member_id, mp.device_serial, mp.external_user_id, mp.card_number
            FROM forge.biometric_member_mappings mp
            JOIN forge.biometric_devices d ON d.branch_id=mp.branch_id AND d.serial_number=mp.device_serial
            JOIN forge.members m ON m.id=mp.member_id
            LEFT JOIN LATERAL (
              SELECT s.start_date, s.end_date + g.days AS end_date FROM forge.memberships s, grace g
              WHERE s.branch_id=$1 AND s.member_id=mp.member_id AND s.status='active' AND s.start_date <= $2::date
                AND s.end_date + g.days >= $2::date AND m.status='active'
                AND NOT EXISTS (SELECT 1 FROM forge.member_suspensions sp
                  WHERE sp.branch_id=mp.branch_id AND sp.member_id=mp.member_id AND sp.lifted_at IS NULL)
              ORDER BY s.end_date DESC LIMIT 1) w ON true
            WHERE mp.branch_id=$1 AND d.revoked_at IS NULL
              AND (mp.sync_status='pending' AND mp.updated_at < now() - interval '1 minute'
                OR mp.sync_status='failed' AND mp.updated_at < now() - interval '10 minutes'
                OR mp.sync_status='synced' AND w.end_date IS NULL AND (mp.access_to IS NULL OR mp.access_to > now())
                OR mp.sync_status IN ('synced','suspended') AND w.end_date IS NOT NULL
                  AND ((mp.access_to AT TIME ZONE $3)::date IS DISTINCT FROM w.end_date
                    OR (mp.access_from AT TIME ZONE $3)::date IS DISTINCT FROM w.start_date))
            ORDER BY w.end_date IS NOT NULL, mp.updated_at LIMIT $4
            """,
            [branchId, today, timeZone, limit],
            row => new MappingTarget(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), Text(row, 4)),
            cancellationToken);

    public Task ConfirmConnectorAsync(string branchId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.biometric_connectors SET last_tested_at=now(), last_error=NULL
            WHERE branch_id=$1 AND (last_error IS NOT NULL OR last_tested_at IS NULL OR last_tested_at < now() - interval '1 hour')
            """,
            [branchId],
            cancellationToken);

    public Task LockIngestAsync(string branchId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtextextended('bio-ingest:'||$1::text,0))", [branchId], cancellationToken);

    public Task UpsertMappingByDeviceUserAsync(
        string id, string branchId, string memberId, string serial, string externalUserId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.biometric_member_mappings AS mp
              (id, branch_id, member_id, device_serial, external_user_id, sync_status, created_at, updated_at)
            VALUES ($1, $2, $3, $4, $5, 'pending', now(), now())
            ON CONFLICT (branch_id, device_serial, external_user_id) DO UPDATE SET
              member_id = excluded.member_id,
              sync_status = CASE WHEN mp.member_id = excluded.member_id THEN mp.sync_status ELSE 'pending' END,
              access_from = CASE WHEN mp.member_id = excluded.member_id THEN mp.access_from END,
              access_to = CASE WHEN mp.member_id = excluded.member_id THEN mp.access_to END,
              last_error = CASE WHEN mp.member_id = excluded.member_id THEN mp.last_error END,
              updated_at = now()
            """,
            [id, branchId, memberId, serial, externalUserId],
            cancellationToken);

    public Task MarkMappingSyncedAsync(string mappingId, Instant? accessFrom, Instant? accessTo, Instant now, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.biometric_member_mappings
            SET access_from=$2::timestamptz, access_to=$3::timestamptz, sync_status='synced', last_synced_at=$4, last_error=NULL, updated_at=$4
            WHERE id=$1
            """,
            [mappingId, accessFrom, accessTo, now],
            cancellationToken);

    public Task MarkMappingSuspendedAsync(string mappingId, Instant now, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.biometric_member_mappings
            SET access_from=NULL, access_to=NULL, sync_status='suspended', last_synced_at=$2, last_error=NULL, updated_at=$2
            WHERE id=$1
            """,
            [mappingId, now],
            cancellationToken);

    public Task MarkMappingFailedAsync(string mappingId, string lastError, Instant now, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.biometric_member_mappings SET sync_status='failed', last_error=$2, updated_at=$3 WHERE id=$1",
            [mappingId, lastError, now],
            cancellationToken);

    public Task DeleteMappingAsync(string branchId, string mappingId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("DELETE FROM forge.biometric_member_mappings WHERE id=$1 AND branch_id=$2", [mappingId, branchId], cancellationToken);

    public Task<IReadOnlyList<MappingTarget>> ReconcileTargetsAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT mp.id, mp.member_id, mp.device_serial, mp.external_user_id, mp.card_number
            FROM forge.biometric_member_mappings mp
            JOIN forge.biometric_devices d ON d.branch_id = mp.branch_id AND d.serial_number = mp.device_serial
            WHERE mp.branch_id = $1 AND d.revoked_at IS NULL
            ORDER BY mp.updated_at ASC
            LIMIT 250
            """,
            [branchId],
            row => new MappingTarget(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), Text(row, 4)),
            cancellationToken);

    public Task<IReadOnlyList<BiometricPunchItem>> PunchesAsync(
        string branchId, string? status, string? serial, BiometricPunchCursor? after, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT p.id, p.device_serial, coalesce(d.device_name, p.device_name), p.external_user_id, p.punch_time_raw, p.punch_at,
                   p.inserted_on_raw, p.in_out_mode, p.verify_mode, p.member_id, m.member_code,
                   CASE WHEN m.id IS NOT NULL THEN trim(m.first_name || ' ' || m.last_name) ELSE NULL END,
                   p.attendance_id, p.ingest_status, p.reviewed_by, p.reviewed_at, p.created_at
            FROM forge.biometric_punch_events p
            LEFT JOIN forge.biometric_devices d ON d.branch_id = p.branch_id AND d.serial_number = p.device_serial
            LEFT JOIN forge.members m ON m.id = p.member_id AND m.branch_id = p.branch_id
            WHERE p.branch_id = $1
              AND ($2::text IS NULL OR $2 = 'all' OR ($2 = 'needs_review' AND p.ingest_status IN ('unmapped','clock_skew_review','rejected_policy','revoked_device')) OR p.ingest_status = $2)
              AND ($3::text IS NULL OR p.device_serial = $3)
              AND ($4::timestamptz IS NULL
                OR (date_trunc('milliseconds', p.punch_at AT TIME ZONE 'UTC'), date_trunc('milliseconds', p.created_at AT TIME ZONE 'UTC'), p.id)
             < ($4::timestamptz AT TIME ZONE 'UTC', $5::timestamptz AT TIME ZONE 'UTC', $6::text))
            ORDER BY date_trunc('milliseconds', p.punch_at AT TIME ZONE 'UTC') DESC, date_trunc('milliseconds', p.created_at AT TIME ZONE 'UTC') DESC, p.id DESC
            LIMIT $7
            """,
            [branchId, status, serial, after?.PunchAt, after?.CreatedAt, after?.Id, take],
            row => new BiometricPunchItem(
                row.GetString(0),
                row.GetString(1),
                Text(row, 2),
                row.GetString(3),
                row.GetString(4),
                JsTimestamp.Format(row.GetFieldValue<Instant>(5)),
                Text(row, 6),
                Text(row, 7),
                Text(row, 8),
                Text(row, 9),
                Text(row, 10),
                Text(row, 11),
                Text(row, 12),
                row.GetString(13),
                Text(row, 14),
                JsTimestamp.Format(OptionalInstant(row, 15)),
                JsTimestamp.Format(row.GetFieldValue<Instant>(16))),
            cancellationToken);

    public Task<int?> CooldownMinutesAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT (value->>'duplicateCheckInMinutes')::int FROM forge.settings WHERE branch_id=$1 AND key='policies'",
            [branchId],
            row => row.IsDBNull(0) ? (int?)null : row.GetInt32(0),
            cancellationToken);

    public Task<IReadOnlyList<MappedMember>> MappedMembersAsync(
        string branchId, IReadOnlyList<string> serials, IReadOnlyList<string> externalUserIds, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT mp.device_serial, mp.external_user_id, mp.member_id, m.status
            FROM unnest($2::text[], $3::text[]) AS k(device_serial, external_user_id)
            JOIN forge.biometric_member_mappings mp
              ON mp.branch_id = $1 AND mp.device_serial = k.device_serial AND mp.external_user_id = k.external_user_id
            JOIN forge.members m ON m.id = mp.member_id
            """,
            [branchId, serials.ToArray(), externalUserIds.ToArray()],
            row => new MappedMember(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3)),
            cancellationToken);

    public Task<Instant?> LastCheckInAsync(string branchId, string memberId, Instant atOrBefore, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT checked_in_at FROM forge.attendance
            WHERE branch_id = $1 AND member_id = $2 AND checked_in_at <= $3
            ORDER BY checked_in_at DESC LIMIT 1
            """,
            [branchId, memberId, atOrBefore],
            row => (Instant?)row.GetFieldValue<Instant>(0),
            cancellationToken);

    public async Task<bool> InsertPunchAsync(PunchWrite write, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(write);
        return await sql.QuerySingleAsync(
            """
            INSERT INTO forge.biometric_punch_events
              (id, branch_id, device_serial, device_name, external_user_id, punch_time_raw, punch_at,
               inserted_on_raw, in_out_mode, verify_mode, member_id, ingest_status, created_at)
            VALUES ($1, $2, $3, $4::text, $5, $6, $7, $8::text, $9::text, $10::text, $11::text, $12, now())
            ON CONFLICT (branch_id, device_serial, external_user_id, punch_time_raw) DO NOTHING
            RETURNING id
            """,
            [
                write.Id, write.BranchId, write.DeviceSerial, write.DeviceName, write.ExternalUserId, write.PunchTimeRaw, write.PunchAt,
                write.InsertedOnRaw, write.InOutMode, write.VerifyMode, write.MemberId, write.IngestStatus,
            ],
            row => row.GetString(0),
            cancellationToken).ConfigureAwait(false) is not null;
    }

    public Task InsertAttendanceAsync(AttendanceWrite write, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(write);
        return sql.ExecuteAsync(
            """
            INSERT INTO forge.attendance (id, branch_id, member_id, gym_day, checked_in_at, source, override_reason, recorded_by, created_at)
            VALUES ($1, $2, $3, $4::date, $5, 'biometric', $6::text, $7, $8)
            """,
            [write.Id, write.BranchId, write.MemberId, write.GymDay, write.CheckedInAt, write.OverrideReason, write.RecordedBy, write.CreatedAt],
            cancellationToken);
    }

    public Task LinkPunchAttendanceAsync(string punchId, string attendanceId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.biometric_punch_events SET attendance_id=$2 WHERE id=$1", [punchId, attendanceId], cancellationToken);

    public Task<PunchRow?> PunchForUpdateAsync(string branchId, string punchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT id, device_serial, external_user_id, punch_at, member_id, ingest_status, attendance_id
            FROM forge.biometric_punch_events WHERE id=$1 AND branch_id=$2 FOR UPDATE
            """,
            [punchId, branchId],
            row => new PunchRow(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetFieldValue<Instant>(3), Text(row, 4), row.GetString(5), Text(row, 6)),
            cancellationToken);

    public Task DismissPunchAsync(string punchId, string reviewedBy, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.biometric_punch_events SET ingest_status='dismissed', reviewed_by=$2, reviewed_at=now() WHERE id=$1",
            [punchId, reviewedBy],
            cancellationToken);

    public Task ResolvePunchAsync(string punchId, string memberId, string attendanceId, string reviewedBy, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            UPDATE forge.biometric_punch_events
            SET member_id=$2, attendance_id=$3, ingest_status='resolved', reviewed_by=$4, reviewed_at=now()
            WHERE id=$1
            """,
            [punchId, memberId, attendanceId, reviewedBy],
            cancellationToken);

    private static BiometricMappingItem ReadMapping(DbDataReader row) =>
        new(
            row.GetString(0),
            row.GetString(1),
            row.GetString(2),
            row.GetString(3),
            row.GetString(4),
            string.Empty,
            row.GetString(5),
            Text(row, 6),
            JsTimestamp.Format(OptionalInstant(row, 7)),
            row.GetString(8),
            Text(row, 9),
            JsTimestamp.Format(OptionalInstant(row, 10)),
            JsTimestamp.Format(OptionalInstant(row, 11)),
            row.GetString(12),
            JsTimestamp.Format(OptionalInstant(row, 13)),
            Text(row, 14),
            JsTimestamp.Format(row.GetFieldValue<Instant>(15)));

    private static string? Text(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);

    private static Instant? OptionalInstant(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetFieldValue<Instant>(ordinal);
}
