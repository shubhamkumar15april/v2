using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Biometrics.Application;

/// <summary>Device sync, time sync, log pulls, the command queue, revocation and the device-user lookup (biometrics.ts).</summary>
public sealed partial class BiometricDevices(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IBiometricGateway gateway,
    IBiometricStore store,
    BiometricSupport support)
{
    public async Task<BiometricDevicesSynced> SyncAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var actor = currentSession.Require();
        await throttle.HitAsync("bio-devices-sync", actor.BranchId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var connection = await support.ActiveConnectionAsync(actor.BranchId, cancellationToken).ConfigureAwait(false);
        var serialFilter = BiometricSupport.OptionalQuery(query.Get("serial"), "serial", 128);
        try
        {
            var reply = await gateway.GetDeviceListAsync(connection, serialFilter, cancellationToken).ConfigureAwait(false);
            var now = support.Clock.GetCurrentInstant();
            var writes = new List<DeviceWrite>();
            foreach (var device in reply.Items)
            {
                var serial = BiometricSupport.Cut(Input.JsTrim(BiometricSupport.StringField(device, "SerialNumber") ?? string.Empty), 128);
                if (serial.Length == 0)
                {
                    continue;
                }

                var name = BiometricSupport.StringField(device, "DeviceName") is { } rawName && Input.JsTrim(rawName).Length > 0 ? Input.JsTrim(rawName) : serial;
                writes.Add(new DeviceWrite(
                    ForgeId.New("bdev"),
                    BiometricSupport.IntField(device, "DeviceID"),
                    serial,
                    BiometricSupport.Cut(name, 200),
                    BiometricSupport.StringField(device, "DeviceIP") is { } ip ? BiometricSupport.Cut(ip, 64) : null,
                    BiometricSupport.StringField(device, "Status") is { } status ? BiometricSupport.Cut(status, 32) : "Unknown",
                    BiometricSupport.IntField(device, "UserCount") ?? 0,
                    BiometricSupport.IntField(device, "FaceCount") ?? 0,
                    BiometricSupport.IntField(device, "FingerCount") ?? 0,
                    BiometricSupport.StringField(device, "LastConnected") is { } connected ? BiometricSupport.Cut(connected, 64) : null,
                    BiometricSupport.StringField(device, "LastLog") is { } log ? BiometricSupport.Cut(log, 64) : null));
            }

            await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    await store.UpsertDevicesAsync(actor.BranchId, writes, now, ct).ConfigureAwait(false);
                    await store.TouchConnectorAsync(actor.BranchId, now, null, ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                        "biometric.devices_synced",
                        "branch",
                        actor.BranchId,
                        new Dictionary<string, object?> { ["count"] = reply.Items.Count },
                        cancellationToken: ct).ConfigureAwait(false);
                    return true;
                },
                cancellationToken).ConfigureAwait(false);
            return new BiometricDevicesSynced(
                reply.Message, reply.Items.Count, await store.DevicesAsync(actor.BranchId, cancellationToken).ConfigureAwait(false));
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            var safe = support.Redact(ex is ForgeProblemException ? ex.Message : "Device sync failed.", connection);
            await store.TouchConnectorAsync(actor.BranchId, support.Clock.GetCurrentInstant(), safe, cancellationToken).ConfigureAwait(false);
            throw;
        }
    }

    public async Task<BiometricDeviceMessage> SyncTimeAsync(string serialParam, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var serial = Input.RequiredString(BiometricSupport.Element(serialParam), "serial", 128);
        await support.VerifyDeviceAsync(actor.BranchId, serial, cancellationToken).ConfigureAwait(false);
        var connection = await support.ActiveConnectionAsync(actor.BranchId, cancellationToken).ConfigureAwait(false);
        var reply = await gateway.SyncTimeAsync(connection, [serial], cancellationToken).ConfigureAwait(false);
        await audit.WriteAsync(
            "biometric.time_synced", "biometric_device", serial, new Dictionary<string, object?> { ["branchId"] = actor.BranchId },
            cancellationToken: cancellationToken).ConfigureAwait(false);
        return new BiometricDeviceMessage(serial, reply.Message);
    }

    public async Task<BiometricDeviceMessage> PullLogsAsync(
        string serialParam, Func<CancellationToken, Task<JsonElement>> readBody, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(readBody);
        var actor = currentSession.Require();
        var serial = Input.RequiredString(BiometricSupport.Element(serialParam), "serial", 128);
        await support.VerifyDeviceAsync(actor.BranchId, serial, cancellationToken).ConfigureAwait(false);
        var input = await BiometricSupport.TolerantBodyAsync(readBody, cancellationToken).ConfigureAwait(false);
        var fromDate = Input.Optional(Input.Get(input, "fromDate"), "fromDate", 32);
        var toDate = Input.Optional(Input.Get(input, "toDate"), "toDate", 32);
        if (fromDate is not null && !LocalDateTimeSpace().IsMatch(fromDate))
        {
            throw Problem.Invalid("fromDate must match 'YYYY-MM-DD HH:mm' or 'YYYY-MM-DD HH:mm:ss'.");
        }

        if (toDate is not null && !LocalDateTimeSpace().IsMatch(toDate))
        {
            throw Problem.Invalid("toDate must match 'YYYY-MM-DD HH:mm' or 'YYYY-MM-DD HH:mm:ss'.");
        }

        var connection = await support.ActiveConnectionAsync(actor.BranchId, cancellationToken).ConfigureAwait(false);
        var reply = await gateway.PullLogsAsync(connection, [serial], fromDate, toDate, cancellationToken).ConfigureAwait(false);
        await audit.WriteAsync(
            "biometric.logs_pulled",
            "biometric_device",
            serial,
            new Dictionary<string, object?> { ["branchId"] = actor.BranchId, ["hasRange"] = fromDate is not null || toDate is not null },
            cancellationToken: cancellationToken).ConfigureAwait(false);
        return new BiometricDeviceMessage(serial, reply.Message);
    }

    public async Task<BiometricCommandList> CommandsAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("executed", "serial");
        var actor = currentSession.Require();
        var serial = BiometricSupport.OptionalQuery(query.Get("serial"), "serial", 128);
        if (serial is not null)
        {
            await support.VerifyDeviceAsync(actor.BranchId, serial, cancellationToken).ConfigureAwait(false);
        }

        var executed = (query.Get("executed") ?? "false").ToLowerInvariant();
        if (executed is not ("true" or "false"))
        {
            throw Problem.Invalid("executed must be 'true' or 'false'.");
        }

        var connection = await support.ActiveConnectionAsync(actor.BranchId, cancellationToken).ConfigureAwait(false);
        var reply = await gateway.GetCommandsAsync(connection, executed == "true", serial, cancellationToken).ConfigureAwait(false);
        return new BiometricCommandList(reply.Message, reply.Items);
    }

    public async Task<BiometricDeviceRevocation> RevokeAsync(
        string serialParam, Func<CancellationToken, Task<JsonElement>> readBody, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(readBody);
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var serial = Input.RequiredString(BiometricSupport.Element(serialParam), "serial", 128);
        var input = await BiometricSupport.TolerantBodyAsync(readBody, cancellationToken).ConfigureAwait(false);
        var reason = Input.Optional(Input.Get(input, "reason"), "reason", 300) ?? "Owner revoked device credentials.";
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var device = await store.DeviceAsync(branch.Id, serial, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Biometric device not found.");
                await store.SetDeviceRevokedAsync(device.Id, revoked: true, ct).ConfigureAwait(false);
                await store.RevokeMappingsAsync(branch.Id, serial, reason, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "biometric.device_revoked",
                    "biometric_device",
                    serial,
                    new Dictionary<string, object?> { ["branchId"] = actor.BranchId, ["reason"] = reason },
                    cancellationToken: ct).ConfigureAwait(false);
                return new BiometricDeviceRevocation(serial, true);
            },
            cancellationToken).ConfigureAwait(false);
    }

    public async Task<BiometricDeviceRevocation> ReinstateAsync(string serialParam, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var serial = Input.RequiredString(BiometricSupport.Element(serialParam), "serial", 128);
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var device = await store.DeviceAsync(branch.Id, serial, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Biometric device not found.");
                await store.SetDeviceRevokedAsync(device.Id, revoked: false, ct).ConfigureAwait(false);
                await store.ReinstateMappingsAsync(branch.Id, serial, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "biometric.device_reinstated", "biometric_device", serial, new Dictionary<string, object?> { ["branchId"] = actor.BranchId },
                    cancellationToken: ct).ConfigureAwait(false);
                return new BiometricDeviceRevocation(serial, false);
            },
            cancellationToken).ConfigureAwait(false);
    }

    public async Task<BiometricDeviceUserList> DeviceUsersAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var serial = Input.Optional(Input.Get(input, "serial"), "serial", 128);
        var externalUserId = Input.Optional(Input.Get(input, "externalUserId"), "externalUserId", 64);
        if (serial is null && externalUserId is null)
        {
            throw Problem.Invalid("Provide either device serial or externalUserId to inspect TimeWatch device users.");
        }

        if (serial is not null)
        {
            await support.VerifyDeviceAsync(actor.BranchId, serial, cancellationToken).ConfigureAwait(false);
        }

        var connection = await support.ActiveConnectionAsync(actor.BranchId, cancellationToken).ConfigureAwait(false);
        var reply = await gateway.GetUserDetailsAsync(connection, externalUserId, serial, cancellationToken).ConfigureAwait(false);
        await audit.WriteAsync(
            "biometric.device_users_inspected",
            "branch",
            actor.BranchId,
            new Dictionary<string, object?> { ["serial"] = serial ?? "all", ["count"] = reply.Items.Count },
            cancellationToken: cancellationToken).ConfigureAwait(false);
        return new BiometricDeviceUserList(reply.Message, [.. reply.Items.Select(DeviceUser)]);
    }

    private static BiometricDeviceUserItem DeviceUser(JsonElement user)
    {
        var templateLength = user.ValueKind == JsonValueKind.Object && user.TryGetProperty("FaceTemplate", out var template)
            ? template.ValueKind switch
            {
                JsonValueKind.String => template.GetString()!.Length,
                JsonValueKind.Array => template.GetArrayLength(),
                _ => 0,
            }
            : 0;
        long? rowId = user.ValueKind == JsonValueKind.Object && user.TryGetProperty("RowID", out var row) && row.ValueKind == JsonValueKind.Number
            && row.TryGetInt64(out var number)
            ? number
            : null;
        return new BiometricDeviceUserItem(
            rowId,
            BiometricSupport.StringField(user, "Name"),
            BiometricSupport.StringField(user, "UserID"),
            BiometricSupport.StringField(user, "DeviceID"),
            BiometricSupport.StringField(user, "AccesstimeFrom"),
            BiometricSupport.StringField(user, "AccesstimeTo"),
            BiometricSupport.StringField(user, "UpdatedOn"),
            templateLength > 0,
            templateLength);
    }

    [GeneratedRegex(@"^[0-9]{4}-[0-9]{2}-[0-9]{2}\s+[0-9]{2}:[0-9]{2}(:[0-9]{2})?\z")]
    private static partial Regex LocalDateTimeSpace();
}
