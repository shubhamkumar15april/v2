namespace Forge.SharedKernel.Problems;

/// <summary>Throw helpers equivalent to <c>invalid</c>, <c>missing</c>, <c>conflict</c> and <c>forbidden</c> in problem.ts.</summary>
public static class Problem
{
    /// <summary>Detail of the 422 for an absent or empty JSON body.</summary>
    public const string BodyRequired = "A JSON body is required.";

    public static ForgeProblemException Invalid(string detail) => new(422, ProblemCodes.ValidationError, detail);

    public static ForgeProblemException Missing(string detail = "Resource not found.") => new(404, ProblemCodes.NotFound, detail);

    public static ForgeProblemException Conflict(string detail, string code = ProblemCodes.Conflict) => new(409, code, detail);

    /// <summary>New business in a branch the Owner closed (<c>branchClosedProblem()</c> in closed-branch.ts).</summary>
    public static ForgeProblemException BranchClosed() =>
        new(409, ProblemCodes.BranchClosed, "This branch is closed. Its records stay available, but it takes no new sales, members, bookings or check-ins.");

    public static ForgeProblemException Forbidden(string detail = "You do not have access to this resource.") =>
        new(403, ProblemCodes.Forbidden, detail);

    public static ForgeProblemException Unauthenticated() => new(401, ProblemCodes.Unauthenticated, "Sign in to continue.");
}
