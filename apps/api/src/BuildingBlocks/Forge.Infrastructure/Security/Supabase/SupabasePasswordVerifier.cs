using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json.Nodes;
using Forge.Infrastructure.Options;
using Microsoft.Extensions.Options;

namespace Forge.Infrastructure.Security.Supabase;

/// <summary>The outcome of checking a password with the identity provider.</summary>
public enum PasswordCheckResult
{
    Valid,
    Invalid,
    Unavailable,
}

/// <summary>Checks a user's current password (owner step-up). Supabase Auth during coexistence; Argon2id after the Identity cutover.</summary>
public interface IPasswordVerifier
{
    Task<(PasswordCheckResult Result, Guid? AuthUserId)> VerifyAsync(string email, string providerPassword, CancellationToken cancellationToken);
}

/// <summary>
/// <c>passwordClient().signInWithPassword()</c> followed by <c>signOut({ scope: "local" })</c>: a password grant against
/// GoTrue whose throwaway session is revoked straight away. Network failures and 5xx answers are "unavailable".
/// </summary>
internal sealed class SupabasePasswordVerifier(IHttpClientFactory httpClientFactory, IOptions<ForgeOptions> options) : IPasswordVerifier
{
    public async Task<(PasswordCheckResult Result, Guid? AuthUserId)> VerifyAsync(string email, string providerPassword, CancellationToken cancellationToken)
    {
        var supabase = options.Value.Supabase;
        if (supabase.Url is null || string.IsNullOrWhiteSpace(supabase.PublishableKey))
        {
            return (PasswordCheckResult.Unavailable, null);
        }

        var client = httpClientFactory.CreateClient(SupabaseAuthBridge.HttpClientName);
        string? accessToken = null;
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(supabase.Url, "/auth/v1/token?grant_type=password"))
            {
                Content = JsonContent.Create(new { email, password = providerPassword }),
            };
            AddApiHeaders(request, supabase.PublishableKey);
            using var response = await client.SendAsync(request, cancellationToken).ConfigureAwait(false);
            // No verdict on the password (5xx, or the provider's own rate limit): not a wrong attempt.
            if ((int)response.StatusCode is >= 500 or 429)
            {
                return (PasswordCheckResult.Unavailable, null);
            }

            if (!response.IsSuccessStatusCode)
            {
                return (PasswordCheckResult.Invalid, null);
            }

            var body = await response.Content.ReadFromJsonAsync<JsonObject>(cancellationToken).ConfigureAwait(false);
            accessToken = body?["access_token"]?.GetValue<string>();
            var userId = body?["user"]?["id"]?.GetValue<string>();
            return (PasswordCheckResult.Valid, Guid.TryParse(userId, out var parsed) ? parsed : null);
        }
        catch (Exception exception) when (exception is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException)
        {
            return (PasswordCheckResult.Unavailable, null);
        }
        finally
        {
            if (accessToken is not null)
            {
                await SignOutAsync(client, supabase, accessToken).ConfigureAwait(false);
            }
        }
    }

    private static async Task SignOutAsync(HttpClient client, SupabaseOptions supabase, string accessToken)
    {
        try
        {
            using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(supabase.Url!, "/auth/v1/logout?scope=local"));
            request.Headers.TryAddWithoutValidation("apikey", supabase.PublishableKey);
            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
            using var response = await client.SendAsync(request, CancellationToken.None).ConfigureAwait(false);
        }
        catch (HttpRequestException)
        {
            // Best effort, like `.catch(() => undefined)` in the BFF.
        }
        catch (TaskCanceledException)
        {
        }
    }

    private static void AddApiHeaders(HttpRequestMessage request, string apiKey)
    {
        request.Headers.TryAddWithoutValidation("apikey", apiKey);
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
        request.Headers.TryAddWithoutValidation("X-Supabase-Api-Version", "2024-01-01");
    }
}
