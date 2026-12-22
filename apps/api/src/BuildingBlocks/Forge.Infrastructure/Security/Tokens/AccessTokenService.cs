using System.Security.Claims;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Options;
using Forge.SharedKernel.Identity;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;
using NodaTime;

namespace Forge.Infrastructure.Security.Tokens;

/// <summary>
/// Issues and validates the short-lived <c>forge_access</c> JWT (HS256, key ring with <c>kid</c>), carried in an
/// HttpOnly cookie. The JWT is a cache of the server-side session: revocation, idle and absolute expiry stay
/// authoritative in <c>forge.sessions</c> (see TargetArchitecture T-06).
/// </summary>
public sealed class AccessTokenService
{
    public const string SessionIdClaim = "sid";
    public const string BranchClaim = "branch";
    public const string MustChangePasswordClaim = "mcp";

    private readonly AccessTokenOptions _options;
    private readonly IClock _clock;
    private readonly Dictionary<string, SymmetricSecurityKey> _keys;
    private readonly JsonWebTokenHandler _handler = new() { SetDefaultTimesOnTokenCreation = false };

    public AccessTokenService(IOptions<ForgeOptions> options, IClock clock)
    {
        ArgumentNullException.ThrowIfNull(options);
        _options = options.Value.AccessTokens;
        _clock = clock;
        _keys = new Dictionary<string, SymmetricSecurityKey>(StringComparer.Ordinal);
        foreach (var (kid, raw) in _options.SigningKeys)
        {
            if (!Base64Url.TryDecode(raw, out var bytes) || bytes.Length < 32)
            {
                throw new InvalidOperationException($"Access token key '{kid}' must be at least 32 base64url-encoded bytes.");
            }

            _keys[kid] = new SymmetricSecurityKey(bytes) { KeyId = kid };
        }

        if (_options.Enabled && !_keys.ContainsKey(_options.ActiveKeyId))
        {
            throw new InvalidOperationException($"Active access token key '{_options.ActiveKeyId}' is not configured.");
        }
    }

    public bool Enabled => _options.Enabled;

    public TimeSpan Lifetime => TimeSpan.FromMinutes(_options.LifetimeMinutes);

    public string Issue(AuthenticatedSession session)
    {
        ArgumentNullException.ThrowIfNull(session);
        var now = _clock.GetCurrentInstant();
        var expires = Instant.Min(now + Duration.FromMinutes(_options.LifetimeMinutes), session.ExpiresAt);
        return _handler.CreateToken(new SecurityTokenDescriptor
        {
            Issuer = _options.Issuer,
            Audience = _options.Audience,
            IssuedAt = now.ToDateTimeUtc(),
            NotBefore = now.ToDateTimeUtc(),
            Expires = expires.ToDateTimeUtc(),
            SigningCredentials = new SigningCredentials(_keys[_options.ActiveKeyId], SecurityAlgorithms.HmacSha256),
            Claims = new Dictionary<string, object>
            {
                [JwtRegisteredClaimNames.Sub] = session.UserId,
                [SessionIdClaim] = session.Id,
                [ClaimTypes.Role] = session.Role,
                [BranchClaim] = session.BranchId,
                [MustChangePasswordClaim] = session.MustChangePassword,
            },
        });
    }

    /// <summary>Returns the session id (<c>sid</c>) of a valid token, or null.</summary>
    public async Task<string?> ValidateAsync(string token)
    {
        if (!_options.Enabled || string.IsNullOrEmpty(token))
        {
            return null;
        }

        var result = await _handler.ValidateTokenAsync(token, new TokenValidationParameters
        {
            ValidIssuer = _options.Issuer,
            ValidAudience = _options.Audience,
            IssuerSigningKeys = _keys.Values,
            ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
            ClockSkew = TimeSpan.FromSeconds(5),
            LifetimeValidator = (notBefore, expires, _, _) =>
            {
                var now = _clock.GetCurrentInstant().ToDateTimeUtc();
                return expires is not null && expires.Value > now && (notBefore is null || notBefore.Value <= now.AddSeconds(5));
            },
        }).ConfigureAwait(false);

        return result.IsValid && result.Claims.TryGetValue(SessionIdClaim, out var sid) && sid is string value ? value : null;
    }
}
