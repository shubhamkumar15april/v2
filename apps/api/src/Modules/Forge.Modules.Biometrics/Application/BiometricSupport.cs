using System.Globalization;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Biometrics.Application;

/// <summary>A member's device access window (<c>computeMemberBiometricState()</c>).</summary>
internal sealed record MemberBiometricState(
    string MemberCode,
    string FullName,
    string MemberStatus,
    string AccessStatus,
    bool Eligible,
    Instant? AccessFromUtc,
    Instant? AccessToUtc,
    string? AccessFromLocal,
    string? AccessToLocal);

/// <summary>The outcome of pushing one mapping to its device; <see cref="Problem"/> is the gateway failure, if any.</summary>
internal sealed record MappingSyncOutcome(bool Ok, bool Eligible, ForgeProblemException? Problem);

/// <summary>Helpers shared by the biometrics use cases: connector loading, device checks and the mapping sync.</summary>
public sealed class BiometricSupport(
    IBiometricStore store,
    IProviderConnectivity secrets,
    IBiometricGateway gateway,
    IMemberAccessStatusReader accessStatuses,
    IClock clock)
{
    internal IClock Clock => clock;

    /// <summary><c>loadActiveConnector()</c>: 409 unless the branch has an enabled connector.</summary>
    internal async Task<BiometricConnection> ActiveConnectionAsync(string branchId, CancellationToken cancellationToken)
    {
        var row = await store.ConnectorAsync(branchId, forUpdate: false, cancellationToken).ConfigureAwait(false);
        if (row is not { Enabled: true })
        {
            throw new ForgeProblemException(
                409, "biometric-not-configured", "Configure and enable the TimeWatch iDMS biometric connector in Settings -> Integrations first.");
        }

        return Connection(branchId, row);
    }

    internal BiometricConnection Connection(string branchId, ConnectorRow row) =>
        new(row.BaseUrl, secrets.UnprotectSecret(row.Ciphertext, $"biometric:{branchId}"), row.AllowLanHttp);

    /// <summary><c>verifyBranchDevice()</c>.</summary>
    internal async Task VerifyDeviceAsync(string branchId, string serial, CancellationToken cancellationToken)
    {
        var device = await store.DeviceAsync(branchId, serial, forUpdate: false, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing("Biometric device not found in this branch. Run Sync Devices first.");
        if (device.Revoked)
        {
            throw Problem.Invalid("Biometric device credential has been revoked.");
        }
    }

    internal string Redact(string message, BiometricConnection connection) => secrets.Redact(message, [connection.ApiKey]);

    internal async Task<MemberBiometricState> MemberStateAsync(BranchInfo branch, string memberId, CancellationToken cancellationToken)
    {
        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var row = await store.MemberDeviceStateAsync(branch.Id, memberId, today, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing("Member not found.");
        var access = await accessStatuses.GetAsync(branch.Id, [memberId], GymCalendar.ParseDate(today), cancellationToken).ConfigureAwait(false);
        var accessStatus = access.GetValueOrDefault(memberId, "inactive");
        var eligible = row.Status == "active" && accessStatus == "active" && row.StartDate is not null && row.EndDate is not null;
        Instant? from = eligible ? GymCalendar.BranchLocalToUtc(branch.TimeZone, row.StartDate!, "00:00:00") : null;
        Instant? to = eligible ? GymCalendar.BranchLocalToUtc(branch.TimeZone, row.EndDate!, "23:59:59") : null;
        return new MemberBiometricState(
            row.MemberCode,
            $"{row.FirstName} {row.LastName}".Trim(),
            row.Status,
            accessStatus,
            eligible,
            from,
            to,
            from is { } f ? GymCalendar.FormatBranchLocalDateTime(branch.TimeZone, f) : null,
            to is { } t ? GymCalendar.FormatBranchLocalDateTime(branch.TimeZone, t) : null);
    }

    /// <summary><c>syncMappingAgainstIdms()</c>: add the device user with the access window, or remove it, and record the result.</summary>
    internal async Task<MappingSyncOutcome> SyncMappingAsync(
        BiometricConnection connection, BranchInfo branch, MappingTarget mapping, CancellationToken cancellationToken)
    {
        var state = await MemberStateAsync(branch, mapping.MemberId, cancellationToken).ConfigureAwait(false);
        var now = clock.GetCurrentInstant();
        try
        {
            if (state.Eligible)
            {
                var name = state.FullName.Length > 64 ? state.FullName[..64] : state.FullName;
                await gateway.AddUserAsync(
                    connection,
                    mapping.ExternalUserId,
                    name.Length > 0 ? name : state.MemberCode,
                    mapping.DeviceSerial,
                    state.AccessFromLocal,
                    state.AccessToLocal,
                    mapping.CardNumber,
                    cancellationToken).ConfigureAwait(false);
                await store.MarkMappingSyncedAsync(mapping.Id, state.AccessFromUtc, state.AccessToUtc, now, cancellationToken).ConfigureAwait(false);
            }
            else
            {
                await gateway.DeleteUserAsync(connection, mapping.ExternalUserId, mapping.DeviceSerial, cancellationToken).ConfigureAwait(false);
                await store.MarkMappingSuspendedAsync(mapping.Id, now, cancellationToken).ConfigureAwait(false);
            }

            return new MappingSyncOutcome(true, state.Eligible, null);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            var problem = ex as ForgeProblemException;
            var safe = Redact(problem?.Message ?? "Device sync failed.", connection);
            await store.MarkMappingFailedAsync(mapping.Id, safe, now, cancellationToken).ConfigureAwait(false);
            return new MappingSyncOutcome(false, false, problem);
        }
    }

    /// <summary>Fills <c>accessStatus</c> (the C# <c>member_access_status</c>) for today in one batch.</summary>
    internal async Task<IReadOnlyList<BiometricMappingItem>> WithAccessAsync(
        BranchInfo branch, IReadOnlyList<BiometricMappingItem> items, CancellationToken cancellationToken)
    {
        if (items.Count == 0)
        {
            return items;
        }

        var today = GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant()));
        var access = await accessStatuses.GetAsync(
            branch.Id, items.Select(i => i.MemberId).Distinct(StringComparer.Ordinal).ToList(), today, cancellationToken).ConfigureAwait(false);
        return [.. items.Select(i => i with { AccessStatus = access.GetValueOrDefault(i.MemberId, "inactive") })];
    }

    internal async Task<BiometricMappingItem> MappingAsync(BranchInfo branch, string mappingId, CancellationToken cancellationToken)
    {
        var row = await store.MappingAsync(branch.Id, mappingId, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing("Biometric member mapping not found.");
        return (await WithAccessAsync(branch, [row], cancellationToken).ConfigureAwait(false))[0];
    }

    internal static JsonElement Element(string value) => JsonSerializer.SerializeToElement(value);

    internal static string? OptionalQuery(string? value, string field, int limit) => value is null ? null : Input.Optional(Element(value), field, limit);

    /// <summary><c>json(context).catch(() =&gt; ({}))</c>: a body that fails to read counts as an empty object.</summary>
    internal static async Task<JsonElement> TolerantBodyAsync(Func<CancellationToken, Task<JsonElement>> readBody, CancellationToken cancellationToken)
    {
        try
        {
            return await readBody(cancellationToken).ConfigureAwait(false);
        }
        catch (ForgeProblemException ex) when (ex.Message == Problem.BodyRequired)
        {
            return JsonSerializer.SerializeToElement(new Dictionary<string, object>());
        }
    }

    /// <summary>JavaScript <c>String(value ?? "")</c> for an iDMS field.</summary>
    internal static string JsText(JsonElement record, string property)
    {
        if (record.ValueKind != JsonValueKind.Object || !record.TryGetProperty(property, out var value))
        {
            return string.Empty;
        }

        return value.ValueKind switch
        {
            JsonValueKind.String => value.GetString()!,
            JsonValueKind.Null or JsonValueKind.Undefined => string.Empty,
            JsonValueKind.True => "true",
            JsonValueKind.False => "false",
            JsonValueKind.Number => value.TryGetInt64(out var whole)
                ? whole.ToString(CultureInfo.InvariantCulture)
                : value.GetDouble().ToString("R", CultureInfo.InvariantCulture),
            JsonValueKind.Object => "[object Object]",
            _ => value.GetRawText(),
        };
    }

    /// <summary>JavaScript truthiness of an iDMS field.</summary>
    internal static bool Truthy(JsonElement record, string property) =>
        record.ValueKind == JsonValueKind.Object && record.TryGetProperty(property, out var value) && Input.IsTruthy(value);

    internal static string? StringField(JsonElement record, string property) =>
        record.ValueKind == JsonValueKind.Object && record.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    internal static int? IntField(JsonElement record, string property) =>
        record.ValueKind == JsonValueKind.Object && record.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.Number
            && value.TryGetInt32(out var number)
            ? number
            : null;

    internal static string Cut(string value, int length) => value.Length > length ? value[..length] : value;
}
