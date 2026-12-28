namespace Forge.Application.Abstractions;

/// <summary>A member's user on a biometric device.</summary>
public sealed record BiometricDeviceUser(string DeviceSerial, string ExternalUserId);

/// <summary>
/// Who may open the door (services/door-access.ts). Forge's own records decide; the devices only hold a copy of the
/// answer. After a save the API updates the copy in the background; what that cannot finish, the job
/// <c>forge-door-access</c> does.
/// </summary>
public interface IMemberBiometricSync
{
    /// <summary>After the commit: never throws. In the API it does not wait for the door either.</summary>
    Task SyncBestEffortAsync(string memberId, CancellationToken cancellationToken);

    /// <summary>
    /// Inside the transaction that forgets where these people are enrolled: writes down that they must come off the
    /// door, so an offline device cannot leave a deleted member with access.
    /// </summary>
    Task QueueRemovalsAsync(string branchId, IReadOnlyList<BiometricDeviceUser> users, CancellationToken cancellationToken);

    /// <summary>After the commit: tries the queued removals without waiting for the next job. Never throws; what fails stays queued.</summary>
    Task DeleteBestEffortAsync(IReadOnlyList<BiometricDeviceUser> users, CancellationToken cancellationToken);
}
