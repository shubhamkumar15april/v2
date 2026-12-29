namespace Forge.SharedKernel.Problems;

/// <summary>Problem codes used by the current Next.js BFF. Values are part of the public HTTP contract.</summary>
public static class ProblemCodes
{
    public const string ValidationError = "validation-error";
    public const string NotFound = "not-found";
    public const string Conflict = "conflict";
    public const string Forbidden = "forbidden";
    public const string Unauthenticated = "unauthenticated";
    public const string InternalError = "internal-error";
    public const string ServiceUnavailable = "service-unavailable";
    public const string ServicePaused = "service-paused";
    public const string RateLimitExceeded = "rate-limit-exceeded";
    public const string CsrfValidationFailed = "csrf-validation-failed";
    public const string PasswordChangeRequired = "password-change-required";
    public const string TwoStepSetupRequired = "two-step-setup-required";
    public const string TemporaryPasswordExpired = "temporary-password-expired";
    public const string MethodOverrideForbidden = "method-override-forbidden";
    public const string MethodNotAllowed = "method-not-allowed";
    public const string InvalidPath = "invalid-path";
    public const string PreconditionRequired = "precondition-required";
    public const string PreconditionFailed = "precondition-failed";
    public const string IdempotencyConflict = "idempotency-conflict";
    public const string InvalidCredentials = "invalid-credentials";
    public const string AuthUnavailable = "auth-unavailable";
    public const string StepUpRequired = "step-up-required";
    public const string MfaStepUpRequired = "mfa-step-up-required";
    public const string BranchChanged = "branch-changed";
    public const string BranchClosed = "branch-closed";
    public const string InvalidApiKey = "invalid-api-key";
    public const string OperationNotPublic = "operation-not-public";
    public const string InsufficientScope = "insufficient-scope";

    /// <summary>Base URI of the problem <c>type</c> member. Kept byte-identical with the TypeScript BFF.</summary>
    public const string TypeBaseUri = "https://forge.invalid/problems/";
}
