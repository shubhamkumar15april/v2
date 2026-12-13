namespace Forge.SharedKernel.Problems;

/// <summary>Throw helpers equivalent to <c>invalid</c>, <c>missing</c>, <c>conflict</c> and <c>forbidden</c> in problem.ts.</summary>
public static class Problem
{
    public static ForgeProblemException Invalid(string detail) => new(422, ProblemCodes.ValidationError, detail);

    public static ForgeProblemException Missing(string detail = "Resource not found.") => new(404, ProblemCodes.NotFound, detail);

    public static ForgeProblemException Conflict(string detail, string code = ProblemCodes.Conflict) => new(409, code, detail);

    public static ForgeProblemException Forbidden(string detail = "You do not have access to this resource.") =>
        new(403, ProblemCodes.Forbidden, detail);

    public static ForgeProblemException Unauthenticated() => new(401, ProblemCodes.Unauthenticated, "Sign in to continue.");
}
