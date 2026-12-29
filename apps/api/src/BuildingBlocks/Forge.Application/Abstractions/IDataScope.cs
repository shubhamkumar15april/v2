using Forge.SharedKernel.Identity;

namespace Forge.Application.Abstractions;

/// <summary>
/// Whose rows this work may see. PostgreSQL enforces it below every query (row-level security); without a scope it shows
/// nothing. The same scopes as platform/data-scope.ts.
/// </summary>
public sealed record DataScope
{
    /// <summary>Before anybody is known: accounts, sessions and invitations, but no gym records.</summary>
    public static readonly DataScope SignIn = new("sign-in", null, []);

    /// <summary>Scheduled work and the first setup, which belong to no one person.</summary>
    public static readonly DataScope System = new("system", null, []);

    private DataScope(string purpose, string? organizationId, IReadOnlyList<string> branchIds)
    {
        if (branchIds.Any(id => id.Contains(',', StringComparison.Ordinal)))
        {
            throw new ArgumentException("A branch id cannot contain a comma.", nameof(branchIds));
        }

        (Purpose, OrganizationId, BranchIds) = (purpose, organizationId, branchIds);
    }

    public string Purpose { get; }

    public string? OrganizationId { get; }

    public IReadOnlyList<string> BranchIds { get; }

    /// <summary>One branch and nothing else, for work that a branch's own address or schedule started.</summary>
    public static DataScope ForBranch(string branchId) => new("session", null, [branchId]);

    /// <summary>
    /// The branches the signed-in person may open, and <paramref name="added"/> ones made in this request. An API key has
    /// its one branch.
    /// </summary>
    public static DataScope ForSession(AuthenticatedSession session, params string[] added)
    {
        ArgumentNullException.ThrowIfNull(session);
        return new("session", session.Reach?.OrganizationId, [.. session.Reach?.BranchIds ?? [session.BranchId], .. added]);
    }
}

/// <summary>Sets the scope of this request's or job's database work.</summary>
public interface IDataScope
{
    /// <summary>From here on, statements see the rows of <paramref name="scope"/> only.</summary>
    Task LimitToAsync(DataScope scope, CancellationToken cancellationToken);
}

public static class DataScopes
{
    /// <summary>
    /// Runs <paramref name="work"/> where the rows of every organization show, as they do at sign-in, and goes back to the
    /// signed-in person's own scope. For questions about somebody who may also belong elsewhere; never put what it finds in
    /// an answer.
    /// </summary>
    public static async Task<T> AcrossOrganizationsAsync<T>(
        this IDataScope scope, AuthenticatedSession? session, Func<Task<T>> work, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(scope);
        ArgumentNullException.ThrowIfNull(work);

        // Nobody is signed in, so the scope is that of sign-in already.
        if (session is null)
        {
            return await work().ConfigureAwait(false);
        }

        await scope.LimitToAsync(DataScope.SignIn, cancellationToken).ConfigureAwait(false);
        T result;
        try
        {
            result = await work().ConfigureAwait(false);
        }
        catch
        {
            try
            {
                await scope.LimitToAsync(DataScope.ForSession(session), cancellationToken).ConfigureAwait(false);
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                // In a transaction that has failed even this statement fails; the first error is the one to report.
            }

            throw;
        }

        await scope.LimitToAsync(DataScope.ForSession(session), cancellationToken).ConfigureAwait(false);
        return result;
    }
}
