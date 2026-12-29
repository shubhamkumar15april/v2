namespace Forge.Application.Abstractions;

/// <summary>
/// Sends one email at once through the branch's messaging gateway, for a message that must not be stored: an invitation
/// holds a secret (<c>emailNow()</c> in integrations.ts).
/// </summary>
public interface IBranchEmail
{
    /// <summary>False when there is no gateway or it did not take the message, so that the page can say so.</summary>
    Task<bool> SendNowAsync(
        string branchId, string recipient, string templateKey, IReadOnlyDictionary<string, object?> payload, CancellationToken cancellationToken);
}
