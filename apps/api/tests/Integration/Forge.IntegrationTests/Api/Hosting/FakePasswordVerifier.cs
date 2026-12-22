using System.Collections.Concurrent;
using Forge.Infrastructure.Security.Supabase;

namespace Forge.IntegrationTests.Api.Hosting;

/// <summary>Stands in for Supabase password checks during Owner step-up: accepts registered (password, auth user) pairs.</summary>
internal sealed class FakePasswordVerifier : IPasswordVerifier
{
    public const string Password = "correct horse";

    private readonly ConcurrentDictionary<Guid, string> _accepted = new();

    public bool Unavailable { get; set; }

    public void Accept(string password, Guid authUserId) => _accepted[authUserId] = password;

    public Task<(PasswordCheckResult Result, Guid? AuthUserId)> VerifyAsync(string email, string providerPassword, CancellationToken cancellationToken)
    {
        if (Unavailable)
        {
            return Task.FromResult<(PasswordCheckResult, Guid?)>((PasswordCheckResult.Unavailable, null));
        }

        var match = _accepted.FirstOrDefault(pair => pair.Value == providerPassword);
        return Task.FromResult<(PasswordCheckResult, Guid?)>(match.Key == Guid.Empty ? (PasswordCheckResult.Invalid, null) : (PasswordCheckResult.Valid, match.Key));
    }
}
