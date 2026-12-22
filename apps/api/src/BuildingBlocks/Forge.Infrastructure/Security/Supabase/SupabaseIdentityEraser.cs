using System.Net;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Options;
using Microsoft.Extensions.Options;

namespace Forge.Infrastructure.Security.Supabase;

/// <summary>
/// <c>authAdmin().deleteUser(id)</c>: <c>DELETE {Supabase:Url}/auth/v1/admin/users/{id}</c> with the service secret
/// (8 s timeout like the BFF's Supabase fetch). A 404 counts as already erased. Without a configured URL and secret
/// (after the Supabase exit) every call reports the service as unavailable, so pending erasure tasks stay queued.
/// </summary>
internal sealed class SupabaseIdentityEraser(IHttpClientFactory httpClientFactory, IOptions<ForgeOptions> options) : IAuthIdentityEraser
{
    public async Task<bool> DeleteUserAsync(string authUserId, CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrEmpty(authUserId);
        var supabase = options.Value.Supabase;
        if (supabase.Url is null || string.IsNullOrEmpty(supabase.SecretKey))
        {
            return false;
        }

        using var request = new HttpRequestMessage(
            HttpMethod.Delete,
            new Uri(supabase.Url, $"auth/v1/admin/users/{Uri.EscapeDataString(authUserId)}"));
        request.Headers.TryAddWithoutValidation("apikey", supabase.SecretKey);
        request.Headers.TryAddWithoutValidation("Authorization", $"Bearer {supabase.SecretKey}");
        try
        {
            using var response = await httpClientFactory.CreateClient(SupabaseAuthBridge.HttpClientName)
                .SendAsync(request, cancellationToken).ConfigureAwait(false);
            return response.IsSuccessStatusCode || response.StatusCode == HttpStatusCode.NotFound;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            return false;
        }
    }
}
