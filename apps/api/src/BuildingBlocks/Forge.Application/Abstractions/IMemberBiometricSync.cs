namespace Forge.Application.Abstractions;

/// <summary>A member's user on a biometric device.</summary>
public sealed record BiometricDeviceUser(string DeviceSerial, string ExternalUserId);

/// <summary>
/// Best-effort device updates after a membership or member change (<c>syncMemberBiometricsBestEffort</c> and
/// <c>deleteBiometricMappingsBestEffort</c> in biometrics.ts). Run after the write commits; they never throw, so
/// offline LAN hardware cannot fail the request. Failed mappings stay marked <c>failed</c> for a retry.
/// </summary>
public interface IMemberBiometricSync
{
    Task SyncBestEffortAsync(string memberId, CancellationToken cancellationToken);

    Task DeleteBestEffortAsync(IReadOnlyList<BiometricDeviceUser> users, CancellationToken cancellationToken);
}
