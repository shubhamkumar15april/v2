using Forge.Modularity;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;

namespace Forge.Api.Pipeline;

/// <summary>
/// Refuses a request sent for a branch that is no longer the session's active branch (architecture review P-1, AR-01).
/// The web client sends the branch a screen was loaded for in <see cref="Header"/>; after a switch in another tab, or
/// after an Owner moved the account, it gets <c>409 branch-changed</c> instead of writing into the new branch or
/// showing its records under the old name. The header only ever refuses: the branch a request may use always comes
/// from the session. Requests without the header are not affected. Mirrors <c>branchChangedProblem()</c> in <c>server/api/branch-guard.ts</c>.
/// </summary>
public static class BranchGuard
{
    public const string Header = "X-Forge-Branch";

    public const string Detail = "Your active branch was changed in another tab. Reload this page before saving.";

    public const string ReadDetail = "Your active branch has changed. Reload this page.";

    public static ForgeProblemException? Check(HttpRequest request, ForgeAccess access, string routePath, AuthenticatedSession? session)
    {
        ArgumentNullException.ThrowIfNull(request);
        ArgumentNullException.ThrowIfNull(access);
        if (HttpMethods.IsOptions(request.Method))
        {
            return null;
        }

        // Sign-in, branch switch, MFA and sign-out change or end the session themselves.
        if (access.IsPublic || routePath.StartsWith("/auth/", StringComparison.Ordinal) || routePath == "/session")
        {
            return null;
        }

        var expected = request.Headers[Header].ToString().Trim();
        if (expected.Length == 0 || session is null || string.Equals(expected, session.BranchId, StringComparison.Ordinal))
        {
            return null;
        }

        var read = HttpMethods.IsGet(request.Method) || HttpMethods.IsHead(request.Method);
        return new ForgeProblemException(409, ProblemCodes.BranchChanged, read ? ReadDetail : Detail);
    }
}
