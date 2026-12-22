using System.Text.Json;

namespace Forge.Application.Abstractions;

/// <summary>How to reach a branch's TimeWatch iDMS gateway (decrypted API key).</summary>
public sealed record BiometricConnection(string BaseUrl, string ApiKey, bool AllowLanHttp);

/// <summary>An iDMS reply: its message and the elements of its <c>Data</c> array (empty when it is not an array).</summary>
public sealed record BiometricReply(string Message, IReadOnlyList<JsonElement> Items);

/// <summary>
/// The TimeWatch iDMS operations used by the biometrics screens (platform/biometric-idms.ts), through the SSRF guard.
/// Gateway failures surface as the BFF's problems (<c>biometric-gateway-unreachable</c>, <c>-error</c>, <c>-rejected</c>).
/// </summary>
public interface IBiometricGateway
{
    /// <summary><c>normalizeIdmsBaseUrl()</c>.</summary>
    string NormalizeBaseUrl(string rawUrl, bool allowLanHttp);

    Task<BiometricReply> GetDeviceListAsync(BiometricConnection connection, string? serialNumber, CancellationToken cancellationToken);

    Task<BiometricReply> SyncTimeAsync(BiometricConnection connection, IReadOnlyList<string> deviceList, CancellationToken cancellationToken);

    Task<BiometricReply> PullLogsAsync(
        BiometricConnection connection, IReadOnlyList<string> deviceList, string? fromDate, string? toDate, CancellationToken cancellationToken);

    Task<BiometricReply> GetCommandsAsync(BiometricConnection connection, bool executed, string? transferToDevice, CancellationToken cancellationToken);

    Task<BiometricReply> GetUserDetailsAsync(BiometricConnection connection, string? userId, string? deviceId, CancellationToken cancellationToken);

    Task<BiometricReply> GetPunchDataAsync(
        BiometricConnection connection, string fromDate, string toDate, string? deviceId, string? userId, CancellationToken cancellationToken);

    Task AddUserAsync(
        BiometricConnection connection,
        string userId,
        string name,
        string deviceId,
        string? accessFrom,
        string? accessTo,
        string? card,
        CancellationToken cancellationToken);

    Task DeleteUserAsync(BiometricConnection connection, string userId, string deviceId, CancellationToken cancellationToken);
}
