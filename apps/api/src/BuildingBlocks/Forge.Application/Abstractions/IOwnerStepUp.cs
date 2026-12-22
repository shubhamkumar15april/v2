using System.Text.Json;

namespace Forge.Application.Abstractions;

/// <summary>
/// <c>verifyOwnerStepUp()</c> (identity/mfa.ts): an Owner re-enters the current password, plus an authenticator or
/// recovery code when MFA is on, before a sensitive action. Reads <c>currentPassword</c>, <c>totpCode</c> (or
/// <c>mfaCode</c>) and <c>recoveryCode</c> from the request body and writes the step-up audit rows in its own transaction.
/// </summary>
public interface IOwnerStepUp
{
    Task VerifyAsync(JsonElement input, string scopeAction, CancellationToken cancellationToken);
}
