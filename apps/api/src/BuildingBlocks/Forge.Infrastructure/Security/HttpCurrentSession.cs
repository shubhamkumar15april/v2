using Forge.Application.Abstractions;
using Forge.SharedKernel.Identity;
using Microsoft.AspNetCore.Http;

namespace Forge.Infrastructure.Security;

/// <summary><see cref="ICurrentSession"/> backed by the session stored by <see cref="ForgeAuthenticationHandler"/>.</summary>
internal sealed class HttpCurrentSession(IHttpContextAccessor accessor) : ICurrentSession
{
    public AuthenticatedSession? Session =>
        accessor.HttpContext?.Items[ForgeAuthenticationHandler.SessionItemKey] as AuthenticatedSession;

    public string TraceId => accessor.HttpContext?.TraceIdentifier ?? string.Empty;
}
