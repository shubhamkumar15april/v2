using Forge.Infrastructure.Security.Supabase;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.UnitTests.Infrastructure;

/// <summary>
/// The owner step-up password check against an in-process GoTrue: <c>signInWithPassword</c> then a local sign-out,
/// with outages reported as "unavailable" (503 <c>auth-unavailable</c>) rather than as wrong passwords.
/// </summary>
public sealed class SupabasePasswordVerifierTests : IAsyncLifetime
{
    private readonly FakeGoTrue _goTrue = new();
    private ServiceProvider _services = null!;

    public async ValueTask InitializeAsync()
    {
        await _goTrue.StartAsync();
        _services = new ServiceCollection().AddHttpClient(SupabaseAuthBridge.HttpClientName).Services.BuildServiceProvider();
    }

    public async ValueTask DisposeAsync()
    {
        await _services.DisposeAsync();
        await _goTrue.DisposeAsync();
    }

    private SupabasePasswordVerifier Verifier(Uri? url) =>
        new(_services.GetRequiredService<IHttpClientFactory>(), TestOptions.Wrap(TestOptions.Create(o =>
        {
            o.Supabase.Url = url;
            o.Supabase.PublishableKey = "sb_publishable_test";
        })));

    [Fact]
    public async Task Correct_password_returns_the_auth_user_and_signs_the_session_out()
    {
        var (result, user) = await Verifier(_goTrue.Url).VerifyAsync("owner@example.com", FakeGoTrue.Password, CancellationToken.None);
        result.Should().Be(PasswordCheckResult.Valid);
        user.Should().Be(_goTrue.UserId);
        _goTrue.LogoutCalls.Should().Be(1);
    }

    [Fact]
    public async Task Wrong_password_is_invalid_and_outages_are_unavailable()
    {
        (await Verifier(_goTrue.Url).VerifyAsync("owner@example.com", "nope", CancellationToken.None)).Result.Should().Be(PasswordCheckResult.Invalid);
        (await Verifier(_goTrue.Url).VerifyAsync("down@example.com", FakeGoTrue.Password, CancellationToken.None)).Result.Should().Be(PasswordCheckResult.Unavailable);
        (await Verifier(new Uri("http://127.0.0.1:1")).VerifyAsync("owner@example.com", FakeGoTrue.Password, CancellationToken.None)).Result
            .Should().Be(PasswordCheckResult.Unavailable);
        (await Verifier(null).VerifyAsync("owner@example.com", FakeGoTrue.Password, CancellationToken.None)).Result.Should().Be(PasswordCheckResult.Unavailable);
        _goTrue.LogoutCalls.Should().Be(0);
    }
}
