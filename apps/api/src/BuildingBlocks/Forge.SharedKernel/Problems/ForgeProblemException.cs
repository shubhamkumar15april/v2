namespace Forge.SharedKernel.Problems;

/// <summary>
/// An expected, client-visible failure rendered as RFC 7807 problem+json.
/// Mirrors <c>Problem</c> in <c>apps/web/src/server/api/problem.ts</c>: the <see cref="Code"/> becomes the
/// last segment of the problem <c>type</c> URI and <see cref="Exception.Message"/> becomes <c>detail</c>.
/// </summary>
public sealed class ForgeProblemException : Exception
{
    public ForgeProblemException(int status, string code, string detail, IReadOnlyDictionary<string, string>? headers = null)
        : base(detail)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(code);
        if (status is < 400 or > 599)
        {
            throw new ArgumentOutOfRangeException(nameof(status), status, "Problem status must be a 4xx or 5xx code.");
        }

        Status = status;
        Code = code;
        Headers = headers ?? new Dictionary<string, string>();
    }

    public ForgeProblemException()
        : this(500, ProblemCodes.InternalError, "An unexpected error occurred.")
    {
    }

    public ForgeProblemException(string message)
        : this(500, ProblemCodes.InternalError, message)
    {
    }

    public ForgeProblemException(string message, Exception innerException)
        : base(message, innerException)
    {
        Status = 500;
        Code = ProblemCodes.InternalError;
        Headers = new Dictionary<string, string>();
    }

    /// <summary>HTTP status code.</summary>
    public int Status { get; }

    /// <summary>Stable machine-readable problem code (for example <c>validation-error</c>).</summary>
    public string Code { get; }

    /// <summary>Extra response headers such as <c>Retry-After</c>.</summary>
    public IReadOnlyDictionary<string, string> Headers { get; }
}
