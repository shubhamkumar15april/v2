using System.Text.Json;
using System.Text.Json.Serialization;
using Forge.Application.Abstractions;
using NodaTime;

namespace Forge.Modules.Biometrics.Application;

public sealed record BiometricConnectorItem(
    string Provider,
    string BaseUrl,
    string ApiKeyMask,
    bool AllowLanHttp,
    bool Enabled,
    string? LastTestedAt,
    string? LastError,
    int Version,
    string UpdatedAt);

public sealed record BiometricDeviceItem(
    string Id,
    int? VendorDeviceId,
    string SerialNumber,
    string DeviceName,
    string? DeviceIp,
    string Status,
    int UserCount,
    int FaceCount,
    int FingerCount,
    string? LastConnectedAt,
    string? LastLogAt,
    string LastSyncedAt,
    string? RevokedAt,
    int Version);

public sealed record BiometricState(BiometricConnectorItem? Connector, IReadOnlyList<BiometricDeviceItem> Devices);

public sealed record BiometricDevicesSynced(string Message, int SyncedCount, IReadOnlyList<BiometricDeviceItem> Devices);

public sealed record BiometricDeviceMessage(string SerialNumber, string Message);

public sealed record BiometricDeviceRevocation(string SerialNumber, bool Revoked);

public sealed record BiometricCommandList(string Message, IReadOnlyList<JsonElement> Items);

public sealed record BiometricMappingItem(
    string Id,
    string MemberId,
    string MemberCode,
    string MemberName,
    string MemberStatus,
    string AccessStatus,
    string DeviceSerial,
    string? DeviceName,
    string? DeviceRevokedAt,
    string ExternalUserId,
    string? CardNumber,
    string? AccessFrom,
    string? AccessTo,
    string SyncStatus,
    string? LastSyncedAt,
    string? LastError,
    string UpdatedAt);

/// <summary>One page of <c>GET /integrations/biometrics/mappings</c>.</summary>
public sealed record BiometricMappingList(IReadOnlyList<BiometricMappingItem> Items, string? NextCursor);

/// <summary>Keyset of the mapping list: last change (milliseconds, as in the response) and id.</summary>
public sealed record BiometricMappingCursor(string UpdatedAt, string Id);

public sealed record BiometricMappingFilter(string BranchId, string? Serial, string? MemberId, string? Status, string? Pattern);

public sealed record BiometricMappingEnrolled(BiometricMappingItem Mapping, bool Synced, bool ActiveAccess);

public sealed record BiometricMappingSaved(BiometricMappingItem Mapping);

public sealed record BiometricMappingDeleted(bool Deleted, string Id);

public sealed record BiometricReconcileSummary(int Total, int Synced, int Failed);

/// <summary>A device user as iDMS reports it (vendor field names kept), without the face template itself.</summary>
public sealed record BiometricDeviceUserItem(
    [property: JsonPropertyName("RowID")] long? RowId,
    [property: JsonPropertyName("Name")] string? Name,
    [property: JsonPropertyName("UserID")] string? UserId,
    [property: JsonPropertyName("DeviceID")] string? DeviceId,
    [property: JsonPropertyName("AccesstimeFrom")] string? AccesstimeFrom,
    [property: JsonPropertyName("AccesstimeTo")] string? AccesstimeTo,
    [property: JsonPropertyName("UpdatedOn")] string? UpdatedOn,
    bool HasFaceTemplate,
    int FaceTemplateBytes);

public sealed record BiometricDeviceUserList(string Message, IReadOnlyList<BiometricDeviceUserItem> Items);

public sealed record BiometricPunchItem(
    string Id,
    string DeviceSerial,
    string? DeviceName,
    string ExternalUserId,
    string PunchTimeRaw,
    string PunchAt,
    string? InsertedOnRaw,
    string? InOutMode,
    string? VerifyMode,
    string? MemberId,
    string? MemberCode,
    string? MemberName,
    string? AttendanceId,
    string IngestStatus,
    string? ReviewedBy,
    string? ReviewedAt,
    string CreatedAt);

public sealed record BiometricPunchList(IReadOnlyList<BiometricPunchItem> Items, string? NextCursor);

/// <summary>Keyset of the punch list: newest punch first, then when it was stored, then id.</summary>
public sealed record BiometricPunchCursor(string PunchAt, string CreatedAt, string Id);

public sealed record BiometricIngestSummary(
    string Message,
    string FromDate,
    string ToDate,
    int Fetched,
    int Inserted,
    int ReplayedSkipped,
    int Admitted,
    int NeedsReview,
    int CooldownDuplicates);

public sealed record BiometricPunchDismissed(string Id, string IngestStatus, string? AttendanceId);

public sealed record BiometricPunchResolved(string Id, string IngestStatus, string MemberId, string AttendanceId);

// Store rows.
public sealed record ConnectorRow(
    string Provider,
    string BaseUrl,
    string Ciphertext,
    string Mask,
    bool AllowLanHttp,
    bool Enabled,
    string? LastTestedAt,
    string? LastError,
    int Version,
    string UpdatedAt);

public sealed record ConnectorWrite(
    string BranchId, string BaseUrl, string Ciphertext, string Mask, bool AllowLanHttp, bool Enabled, int NextVersion, string UpdatedBy);

public sealed record DeviceWrite(
    string Id,
    int? VendorDeviceId,
    string SerialNumber,
    string DeviceName,
    string? DeviceIp,
    string Status,
    int UserCount,
    int FaceCount,
    int FingerCount,
    string? LastConnectedAt,
    string? LastLogAt);

public sealed record DeviceRow(string Id, bool Revoked);

public sealed record MemberDeviceRow(string MemberCode, string FirstName, string LastName, string Status, string? StartDate, string? EndDate);

public sealed record MappingTarget(string Id, string MemberId, string DeviceSerial, string ExternalUserId, string? CardNumber);

public sealed record MappedMember(string DeviceSerial, string ExternalUserId, string MemberId, string MemberStatus);

public sealed record PunchWrite(
    string Id,
    string BranchId,
    string DeviceSerial,
    string? DeviceName,
    string ExternalUserId,
    string PunchTimeRaw,
    Instant PunchAt,
    string? InsertedOnRaw,
    string? InOutMode,
    string? VerifyMode,
    string? MemberId,
    string IngestStatus);

public sealed record AttendanceWrite(
    string Id, string BranchId, string MemberId, string GymDay, Instant CheckedInAt, string? OverrideReason, string RecordedBy, Instant CreatedAt);

public sealed record PunchRow(string Id, string DeviceSerial, string ExternalUserId, Instant PunchAt, string? MemberId, string IngestStatus, string? AttendanceId);

/// <summary>SQL from biometrics.ts; mapping rows come back with an empty <c>AccessStatus</c> for the caller to fill.</summary>
public interface IBiometricStore
{
    Task<ConnectorRow?> ConnectorAsync(string branchId, bool forUpdate, CancellationToken cancellationToken);

    Task UpsertConnectorAsync(ConnectorWrite write, CancellationToken cancellationToken);

    Task TouchConnectorAsync(string branchId, Instant testedAt, string? lastError, CancellationToken cancellationToken);

    Task<IReadOnlyList<BiometricDeviceItem>> DevicesAsync(string branchId, CancellationToken cancellationToken);

    Task UpsertDevicesAsync(string branchId, IReadOnlyList<DeviceWrite> devices, Instant syncedAt, CancellationToken cancellationToken);

    Task<DeviceRow?> DeviceAsync(string branchId, string serial, bool forUpdate, CancellationToken cancellationToken);

    Task<IReadOnlySet<string>> RevokedSerialsAsync(string branchId, CancellationToken cancellationToken);

    Task SetDeviceRevokedAsync(string deviceId, bool revoked, CancellationToken cancellationToken);

    Task RevokeMappingsAsync(string branchId, string serial, string reason, CancellationToken cancellationToken);

    Task ReinstateMappingsAsync(string branchId, string serial, CancellationToken cancellationToken);

    Task<IReadOnlyList<BiometricMappingItem>> MappingsAsync(BiometricMappingFilter filter, BiometricMappingCursor? after, int take, CancellationToken cancellationToken);

    Task<BiometricMappingItem?> MappingAsync(string branchId, string mappingId, CancellationToken cancellationToken);

    Task<MemberDeviceRow?> MemberDeviceStateAsync(string branchId, string memberId, string today, CancellationToken cancellationToken);

    Task<bool> DeviceUserTakenAsync(string branchId, string serial, string externalUserId, string memberId, CancellationToken cancellationToken);

    Task<string> UpsertMappingAsync(
        string id, string branchId, string memberId, string serial, string externalUserId, string? cardNumber, Instant now, CancellationToken cancellationToken);

    /// <summary>Row-locks the members (as desk check-in does) so ingest and desk check-in serialize per member.</summary>
    Task LockMembersAsync(string branchId, IReadOnlyList<string> memberIds, CancellationToken cancellationToken);

    /// <summary>The given members that have an open suspension (<c>suspendedMemberIds()</c> in services/suspensions.ts).</summary>
    Task<IReadOnlyList<string>> SuspendedMembersAsync(string branchId, IReadOnlyList<string> memberIds, CancellationToken cancellationToken);

    /// <summary>The given (device, user, raw time) punches that are already stored.</summary>
    Task<IReadOnlySet<(string Serial, string User, string Time)>> StoredPunchesAsync(
        string branchId, IReadOnlyList<string> serials, IReadOnlyList<string> users, IReadOnlyList<string> times, CancellationToken cancellationToken);

    /// <summary>Branches whose gateway is switched on, for the scheduled fetch (every branch, no session).</summary>
    Task<IReadOnlyList<BranchInfo>> BranchesWithGatewayAsync(CancellationToken cancellationToken);

    /// <summary>Every branch whose gateway is switched on, closed ones included.</summary>
    Task<IReadOnlyList<BranchInfo>> BranchesWithDoorsAsync(CancellationToken cancellationToken);

    /// <summary>The member's users on this device under another number than <paramref name="externalUserId"/>.</summary>
    Task<IReadOnlyList<BiometricDeviceUser>> OtherDeviceUsersAsync(
        string branchId, string serial, string memberId, string externalUserId, CancellationToken cancellationToken);

    /// <summary>Drops removals whose device user belongs to somebody again, then returns those due.</summary>
    Task<IReadOnlyList<BiometricDeviceUser>> DueRemovalsAsync(string branchId, int limit, CancellationToken cancellationToken);

    Task CompleteRemovalAsync(string branchId, BiometricDeviceUser user, CancellationToken cancellationToken);

    Task PostponeRemovalAsync(string branchId, BiometricDeviceUser user, string reason, CancellationToken cancellationToken);

    Task<IReadOnlyList<MappingTarget>> OutdatedMappingsAsync(
        string branchId, string today, string timeZone, int limit, CancellationToken cancellationToken);

    /// <summary>Records a working gateway, at most once an hour unless it was failing.</summary>
    Task ConfirmConnectorAsync(string branchId, CancellationToken cancellationToken);

    /// <summary>Transaction-scoped advisory lock serializing punch ingest per branch.</summary>
    Task LockIngestAsync(string branchId, CancellationToken cancellationToken);

    Task UpsertMappingByDeviceUserAsync(
        string id, string branchId, string memberId, string serial, string externalUserId, CancellationToken cancellationToken);

    Task MarkMappingSyncedAsync(string mappingId, Instant? accessFrom, Instant? accessTo, Instant now, CancellationToken cancellationToken);

    Task MarkMappingSuspendedAsync(string mappingId, Instant now, CancellationToken cancellationToken);

    Task MarkMappingFailedAsync(string mappingId, string lastError, Instant now, CancellationToken cancellationToken);

    Task DeleteMappingAsync(string branchId, string mappingId, CancellationToken cancellationToken);

    Task<IReadOnlyList<MappingTarget>> ReconcileTargetsAsync(string branchId, CancellationToken cancellationToken);

    Task<IReadOnlyList<BiometricPunchItem>> PunchesAsync(
        string branchId, string? status, string? serial, BiometricPunchCursor? after, int take, CancellationToken cancellationToken);

    Task<int?> CooldownMinutesAsync(string branchId, CancellationToken cancellationToken);

    Task<IReadOnlyList<MappedMember>> MappedMembersAsync(
        string branchId, IReadOnlyList<string> serials, IReadOnlyList<string> externalUserIds, CancellationToken cancellationToken);

    Task<Instant?> LastCheckInAsync(string branchId, string memberId, Instant atOrBefore, CancellationToken cancellationToken);

    Task<bool> InsertPunchAsync(PunchWrite write, CancellationToken cancellationToken);

    Task InsertAttendanceAsync(AttendanceWrite write, CancellationToken cancellationToken);

    Task LinkPunchAttendanceAsync(string punchId, string attendanceId, CancellationToken cancellationToken);

    Task<PunchRow?> PunchForUpdateAsync(string branchId, string punchId, CancellationToken cancellationToken);

    Task DismissPunchAsync(string punchId, string reviewedBy, CancellationToken cancellationToken);

    Task ResolvePunchAsync(string punchId, string memberId, string attendanceId, string reviewedBy, CancellationToken cancellationToken);
}
