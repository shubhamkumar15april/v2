namespace Forge.Application.Abstractions;

/// <summary>
/// Lets a background job use the ordinary use cases, which are scoped to the session's branch. While it is on,
/// <see cref="ICurrentSession"/> answers a manager of that branch whose user id is <c>system:&lt;job&gt;</c>, and audit rows
/// carry <see cref="AuditActor.System"/>. It never applies to an HTTP request.
/// </summary>
public interface ISystemSession
{
    /// <summary>Start of the user id of every job.</summary>
    const string UserPrefix = "system:";

    /// <summary>Acts for <paramref name="job"/> in the branch until the result is disposed.</summary>
    IDisposable ActAs(string job, string branchId);
}
