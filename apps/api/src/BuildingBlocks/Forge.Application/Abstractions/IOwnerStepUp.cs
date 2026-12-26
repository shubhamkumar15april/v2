using System.Text.Json;

namespace Forge.Application.Abstractions;

/// <summary>
/// <c>verifyStepUp()</c> and <c>verifyOwnerStepUp()</c> (identity/mfa.ts): the signed-in person re-enters their own password,
/// plus an authenticator or recovery code when MFA is on, before a sensitive action. Wrong answers count toward the account
/// lock (<see cref="IRecheckGuard"/>). Reads <c>currentPassword</c>, <c>totpCode</c> (or
/// <c>mfaCode</c>) and <c>recoveryCode</c> from the request body and writes the step-up audit rows in its own transaction.
/// </summary>
public interface IOwnerStepUp
{
    /// <summary>For actions only an Owner may take; anyone else is refused.</summary>
    Task VerifyAsync(JsonElement input, string scopeAction, CancellationToken cancellationToken);

    /// <summary>For actions the operation's own role check already allows.</summary>
    Task VerifyActorAsync(JsonElement input, string scopeAction, CancellationToken cancellationToken);
}
