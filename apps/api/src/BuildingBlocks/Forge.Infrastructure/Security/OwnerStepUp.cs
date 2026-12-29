using System.Globalization;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Security.Passwords;
using Forge.Infrastructure.Security.Supabase;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Infrastructure.Security;

/// <inheritdoc cref="IOwnerStepUp"/>
internal sealed class OwnerStepUp(
    ICurrentSession currentSession,
    IRequestThrottle throttle,
    IPasswordVerifier passwords,
    IRecheckGuard guard,
    IUnitOfWork unitOfWork,
    ISqlExecutor sql,
    IAuditWriter audit,
    MfaSecretProtector mfa,
    IClock clock) : IOwnerStepUp
{
    private const string ReplaySql = """
        SELECT id FROM forge.audit_events
        WHERE entity_type='user' AND entity_id=$1 AND action='auth.mfa_verified'
          AND occurred_at > now() - interval '120 seconds'
          AND (metadata->>'totpStep') ~ '^[0-9]+$'
          AND (metadata->>'totpStep')::bigint >= $2
        LIMIT 1
        """;

    public async Task VerifyAsync(JsonElement input, string scopeAction, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        // Once permissions decide, the operation's own permission has already been checked.
        if (actor.Role != Roles.Owner && !actor.Access.Mode.UsesAssignments)
        {
            throw Problem.Forbidden("Owner privileges and step-up verification are required.");
        }

        await VerifyActorAsync(input, scopeAction, cancellationToken).ConfigureAwait(false);
    }

    public async Task VerifyActorAsync(JsonElement input, string scopeAction, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var owner = actor.Role == Roles.Owner;
        await throttle.HitAsync("owner-stepup", actor.UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var currentPassword = Text(input, "currentPassword");
        if (currentPassword is not { Length: > 0 and <= 256 } || currentPassword.Contains('\0', StringComparison.Ordinal))
        {
            throw new ForgeProblemException(
                403, ProblemCodes.StepUpRequired, $"Enter your current {(owner ? "Owner " : string.Empty)}password to authorize this sensitive action.");
        }

        await guard.RefuseWhileLockedAsync(actor.UserId, cancellationToken).ConfigureAwait(false);

        var (result, authUserId) = await passwords.VerifyAsync(actor.Email, ProviderPassword.Encode(currentPassword), cancellationToken).ConfigureAwait(false);
        if (result == PasswordCheckResult.Unavailable)
        {
            throw new ForgeProblemException(503, ProblemCodes.AuthUnavailable, "Supabase Auth is temporarily unavailable.");
        }

        if (result != PasswordCheckResult.Valid || authUserId is null || authUserId != actor.AuthUserId)
        {
            await guard.RecordFailureAsync(actor, scopeAction, "password", cancellationToken).ConfigureAwait(false);
            throw new ForgeProblemException(403, ProblemCodes.InvalidCredentials, $"{(owner ? "Owner password" : "Password")} verification failed.");
        }

        // A wrong code is returned, not thrown, so that the attempt can be counted after this transaction.
        var wrongCode = await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var mfaEnabled = await sql.QuerySingleAsync(
                            "SELECT id, mfa_enabled FROM forge.users WHERE id=$1 FOR UPDATE", [actor.UserId], row => (bool?)row.GetBoolean(1), ct)
                        .ConfigureAwait(false) ?? throw Problem.Unauthenticated();
                    if (mfaEnabled && await VerifySecondFactorAsync(actor, input, ct).ConfigureAwait(false) is { } wrong)
                    {
                        return wrong;
                    }

                    await guard.ClearAsync(actor.UserId, ct).ConfigureAwait(false);
                    await audit.WriteAsync("auth.step_up_verified", "user", actor.UserId, new Dictionary<string, object?> { ["scopeAction"] = scopeAction }, cancellationToken: ct)
                        .ConfigureAwait(false);
                    return (string?)null;
                },
                cancellationToken)
            .ConfigureAwait(false);
        if (wrongCode is not null)
        {
            await guard.RecordFailureAsync(actor, scopeAction, "code", cancellationToken).ConfigureAwait(false);
            throw new ForgeProblemException(403, ProblemCodes.InvalidCredentials, wrongCode);
        }
    }

    /// <summary>Null when the code is right; otherwise the message for a wrong one.</summary>
    private async Task<string?> VerifySecondFactorAsync(AuthenticatedSession actor, JsonElement input, CancellationToken ct)
    {
        var recovery = Text(input, "recoveryCode")?.Trim() ?? string.Empty;
        var totpInput = (Text(input, "totpCode") ?? Text(input, "mfaCode"))?.Trim() ?? string.Empty;
        if (recovery.Length == 0 && totpInput.Length == 0)
        {
            throw new ForgeProblemException(
                403, ProblemCodes.MfaStepUpRequired, "Enter your 6-digit authenticator code (or a recovery code) to authorize this action.");
        }

        if (recovery.Length > 0)
        {
            var consumed = await sql.QuerySingleAsync(
                    "UPDATE forge.mfa_recovery_codes SET used_at=now() WHERE user_id=$1 AND code_hash=$2 AND used_at IS NULL RETURNING id",
                    [actor.UserId, AppSecret.Hash(recovery.ToUpperInvariant())],
                    row => row.GetString(0),
                    ct)
                .ConfigureAwait(false);
            if (consumed is null)
            {
                return "Invalid MFA recovery code.";
            }

            await audit.WriteAsync("auth.mfa_recovery_used", "user", actor.UserId, cancellationToken: ct).ConfigureAwait(false);
            return null;
        }

        var envelope = await sql.QuerySingleAsync(
                "SELECT secret_base32 FROM forge.mfa_credentials WHERE user_id=$1 AND verified_at IS NOT NULL FOR UPDATE",
                [actor.UserId],
                row => row.GetString(0),
                ct)
            .ConfigureAwait(false);
        var step = envelope is null ? null : Totp.Match(mfa.Unprotect(envelope, actor.UserId), totpInput, clock.GetCurrentInstant());
        if (step is null)
        {
            return "Invalid authenticator code.";
        }

        var replayed = await sql.QuerySingleAsync(ReplaySql, [actor.UserId, step.Value], row => row.GetString(0), ct).ConfigureAwait(false);
        if (replayed is not null)
        {
            throw new ForgeProblemException(403, ProblemCodes.InvalidCredentials, "Wait for the next 30-second authenticator code and retry.");
        }

        await audit.WriteAsync(
                "auth.mfa_verified", "user", actor.UserId,
                new Dictionary<string, object?> { ["totpStep"] = step.Value.ToString(CultureInfo.InvariantCulture) }, cancellationToken: ct)
            .ConfigureAwait(false);
        return null;
    }

    private static string? Text(JsonElement input, string property) =>
        input.ValueKind == JsonValueKind.Object && input.TryGetProperty(property, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;
}
