using System.Security.Cryptography;
using System.Text;
using Forge.Api.Problems;
using Forge.Infrastructure.Options;
using Forge.Modularity;
using Forge.SharedKernel.Problems;
using Microsoft.Extensions.Options;

namespace Forge.Api.Pipeline;

/// <summary>
/// Optional second lock behind Cloudflare Access: when <c>Forge:Http:EdgeSecret</c> is set, every <c>/api/v1</c>
/// request must carry the matching <c>X-Forge-Edge</c> header that the edge Worker (apps/web/worker) adds. A request
/// that reaches the tunnel hostname directly, skipping the edge checks, gets 403 before routing, authentication or any
/// database work. Health probes (<c>/healthz</c>, <c>/readyz</c>) are outside <c>/api/v1</c> and unaffected.
/// </summary>
public sealed class EdgeGuardMiddleware(RequestDelegate next, IOptions<ForgeOptions> options)
{
    public const string HeaderName = "X-Forge-Edge";

    private readonly byte[]? _expected = string.IsNullOrEmpty(options?.Value.Http.EdgeSecret)
        ? null
        : SHA256.HashData(Encoding.UTF8.GetBytes(options.Value.Http.EdgeSecret));

    public async Task InvokeAsync(HttpContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        if (_expected is not null && ApiPaths.IsApi(context.Request.Path) && !Matches(context.Request.Headers[HeaderName].ToString()))
        {
            await ProblemResponses.WriteAsync(context, new ForgeProblemException(403, ProblemCodes.Forbidden, "You do not have access to this resource.")).ConfigureAwait(false);
            return;
        }

        await next(context).ConfigureAwait(false);
    }

    // Hashing first gives equal-length inputs, so the comparison time reveals neither the secret nor its length.
    private bool Matches(string supplied) =>
        CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(supplied)), _expected);
}
