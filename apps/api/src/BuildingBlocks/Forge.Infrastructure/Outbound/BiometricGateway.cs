using System.Text.Json;
using System.Text.Json.Nodes;
using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Outbound;

/// <summary><see cref="IBiometricGateway"/> over <see cref="IdmsClient"/>: the remaining wrappers of platform/biometric-idms.ts.</summary>
internal sealed class BiometricGateway(IdmsClient idms) : IBiometricGateway
{
    public string NormalizeBaseUrl(string rawUrl, bool allowLanHttp) => IdmsClient.NormalizeBaseUrl(rawUrl, allowLanHttp);

    public Task<BiometricReply> GetDeviceListAsync(BiometricConnection connection, string? serialNumber, CancellationToken cancellationToken)
    {
        var payload = new JsonObject();
        if (!string.IsNullOrEmpty(serialNumber))
        {
            payload["SerialNumber"] = serialNumber;
        }

        return CallAsync(connection, "GetDeviceList", payload, cancellationToken);
    }

    public Task<BiometricReply> SyncTimeAsync(BiometricConnection connection, IReadOnlyList<string> deviceList, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(deviceList);
        RequireDevices(deviceList);
        return CallAsync(connection, "SyncTime", new JsonObject { ["DeviceList"] = Strings(deviceList) }, cancellationToken);
    }

    public Task<BiometricReply> PullLogsAsync(
        BiometricConnection connection, IReadOnlyList<string> deviceList, string? fromDate, string? toDate, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(deviceList);
        RequireDevices(deviceList);
        var payload = new JsonObject { ["DeviceList"] = Strings(deviceList) };
        if (!string.IsNullOrEmpty(fromDate))
        {
            payload["FromDate"] = fromDate;
        }

        if (!string.IsNullOrEmpty(toDate))
        {
            payload["ToDate"] = toDate;
        }

        return CallAsync(connection, "PullLogs", payload, cancellationToken);
    }

    public Task<BiometricReply> GetCommandsAsync(BiometricConnection connection, bool executed, string? transferToDevice, CancellationToken cancellationToken)
    {
        var payload = new JsonObject { ["Executed"] = executed ? "true" : "false" };
        if (!string.IsNullOrEmpty(transferToDevice))
        {
            payload["TransferToDevice"] = transferToDevice;
        }

        return CallAsync(connection, "GetCommands", payload, cancellationToken);
    }

    public Task<BiometricReply> GetUserDetailsAsync(BiometricConnection connection, string? userId, string? deviceId, CancellationToken cancellationToken)
    {
        if (string.IsNullOrEmpty(userId) && string.IsNullOrEmpty(deviceId))
        {
            throw Problem.Invalid("Provide either UserID or DeviceID when querying TimeWatch iDMS users.");
        }

        return CallAsync(
            connection, "GetUserDetails", new JsonObject { ["UserID"] = userId ?? string.Empty, ["DeviceID"] = deviceId ?? string.Empty }, cancellationToken);
    }

    public Task<BiometricReply> GetPunchDataAsync(
        BiometricConnection connection, string fromDate, string toDate, string? deviceId, string? userId, CancellationToken cancellationToken)
    {
        var payload = new JsonObject { ["FromDate"] = fromDate, ["ToDate"] = toDate };
        if (!string.IsNullOrEmpty(deviceId))
        {
            payload["DeviceID"] = deviceId;
        }

        if (!string.IsNullOrEmpty(userId))
        {
            payload["UserID"] = userId;
        }

        return CallAsync(connection, "GetPunchData", payload, cancellationToken);
    }

    public Task AddUserAsync(
        BiometricConnection connection,
        string userId,
        string name,
        string deviceId,
        string? accessFrom,
        string? accessTo,
        string? card,
        CancellationToken cancellationToken) =>
        idms.AddUserAsync(Map(connection), userId, name, deviceId, accessFrom, accessTo, card, cancellationToken);

    public Task DeleteUserAsync(BiometricConnection connection, string userId, string deviceId, CancellationToken cancellationToken) =>
        idms.DeleteUserAsync(Map(connection), userId, deviceId, cancellationToken);

    private async Task<BiometricReply> CallAsync(BiometricConnection connection, string operation, JsonObject payload, CancellationToken cancellationToken)
    {
        var reply = await idms.CallAsync(Map(connection), operation, payload, cancellationToken).ConfigureAwait(false);
        IReadOnlyList<JsonElement> items = reply.Data.ValueKind == JsonValueKind.Array ? [.. reply.Data.EnumerateArray()] : [];
        return new BiometricReply(reply.Message, items);
    }

    private static IdmsConnection Map(BiometricConnection connection)
    {
        ArgumentNullException.ThrowIfNull(connection);
        return new IdmsConnection(connection.BaseUrl, connection.ApiKey, connection.AllowLanHttp);
    }

    private static void RequireDevices(IReadOnlyList<string> deviceList)
    {
        if (deviceList.Count == 0)
        {
            throw Problem.Invalid("At least one device serial number is required.");
        }
    }

    private static JsonArray Strings(IReadOnlyList<string> values) => [.. values.Select(v => (JsonNode?)JsonValue.Create(v))];
}
