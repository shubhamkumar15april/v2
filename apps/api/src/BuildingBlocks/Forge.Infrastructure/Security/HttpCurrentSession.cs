using Forge.Application.Abstractions;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identity;
using Microsoft.AspNetCore.Http;
using NodaTime;

namespace Forge.Infrastructure.Security;

/// <summary>
/// <see cref="ICurrentSession"/> backed by the session stored by <see cref="ForgeAuthenticationHandler"/>, or by the one a
/// background job opened. Inside an HTTP request only the authenticated session counts.
/// </summary>
internal sealed class HttpCurrentSession(IHttpContextAccessor accessor) : ICurrentSession, ISystemSession
{
    private AuthenticatedSession? _job;

    public AuthenticatedSession? Session =>
        accessor.HttpContext is { } http ? http.Items[ForgeAuthenticationHandler.SessionItemKey] as AuthenticatedSession : _job;

    public string TraceId => accessor.HttpContext?.TraceIdentifier ?? string.Empty;

    public IDisposable ActAs(string job, string branchId)
    {
        if (accessor.HttpContext is not null)
        {
            throw new InvalidOperationException("Only background jobs may act as the system.");
        }

        _job = new AuthenticatedSession(
            string.Empty, $"{ISystemSession.UserPrefix}{job}", Roles.Manager, branchId, string.Empty, string.Empty, string.Empty, false, string.Empty, string.Empty,
            Instant.MinValue, false, null, null, null, null);
        return new Scope(this);
    }

    private sealed class Scope(HttpCurrentSession owner) : IDisposable
    {
        public void Dispose() => owner._job = null;
    }
}
