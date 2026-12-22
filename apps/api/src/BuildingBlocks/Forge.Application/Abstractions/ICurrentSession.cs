using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;

namespace Forge.Application.Abstractions;

/// <summary>Access to the authenticated Forge session of the current request (<c>identify()</c> in api/context.ts).</summary>
public interface ICurrentSession
{
    /// <summary>The session, or null for anonymous requests.</summary>
    AuthenticatedSession? Session { get; }

    /// <summary>The correlation id of the current request (<c>traceId</c>).</summary>
    string TraceId { get; }

    /// <summary>Returns the session or throws 401 <c>unauthenticated</c>.</summary>
    AuthenticatedSession Require() => Session ?? throw Problem.Unauthenticated();
}
