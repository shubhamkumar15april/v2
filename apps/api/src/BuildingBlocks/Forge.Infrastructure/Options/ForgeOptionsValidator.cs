using System.Net;
using System.Text.RegularExpressions;
using FluentValidation;
using Forge.Infrastructure.Crypto;
using Microsoft.Extensions.Options;

namespace Forge.Infrastructure.Options;

/// <summary>
/// Startup validation of all Forge settings. Misconfiguration fails the host before it accepts traffic
/// (<c>ValidateOnStart</c>), with messages naming the exact setting.
/// </summary>
public sealed partial class ForgeOptionsValidator : AbstractValidator<ForgeOptions>
{
    public ForgeOptionsValidator()
    {
        RuleFor(o => o.AppSecret)
            .Must(BeA32ByteKey)
            .WithMessage("Forge:AppSecret must contain 32 base64url-encoded random bytes.");
        RuleFor(o => o.Database.Runtime)
            .NotEmpty()
            .WithMessage("Forge:Database:Runtime (the forge_runtime connection) is required.");
        RuleFor(o => o.Database.QueryTimeoutMs).InclusiveBetween(1000, 120000)
            .WithMessage("Forge:Database:QueryTimeoutMs must be between 1000 and 120000.");
        RuleFor(o => o.Database.PoolMax).InclusiveBetween(2, 100).When(o => o.Database.PoolMax is not null)
            .WithMessage("Forge:Database:PoolMax must be between 2 and 100.");
        RuleFor(o => o.Session.IdleMinutes).InclusiveBetween(1, 24 * 60)
            .WithMessage("Forge:Session:IdleMinutes must be between 1 and 1440.");
        RuleFor(o => o.Session.AbsoluteHours).InclusiveBetween(1, 24 * 30)
            .WithMessage("Forge:Session:AbsoluteHours must be between 1 and 720.");

        RuleFor(o => o)
            .Must(o => !(o.AccessTokens.Enabled && o.Supabase.RequireAuthBinding))
            .WithMessage("Forge:AccessTokens:Enabled requires Forge:Supabase:RequireAuthBinding=false (JWT sessions follow the Identity cutover).");
        RuleFor(o => o.Supabase.Url)
            .Must(u => u is not null && u.IsAbsoluteUri && (u.Scheme == Uri.UriSchemeHttps || u.Scheme == Uri.UriSchemeHttp))
            .When(o => o.Supabase.RequireAuthBinding)
            .WithMessage("Forge:Supabase:Url must be an absolute http(s) URL while RequireAuthBinding is enabled.");
        RuleFor(o => o.Supabase.PublishableKey).NotEmpty().When(o => o.Supabase.RequireAuthBinding)
            .WithMessage("Forge:Supabase:PublishableKey is required while RequireAuthBinding is enabled.");

        RuleFor(o => o.AccessTokens).Must(t => t.SigningKeys.ContainsKey(t.ActiveKeyId)).When(o => o.AccessTokens.Enabled)
            .WithMessage(o => $"Forge:AccessTokens:SigningKeys must contain the active key '{o.AccessTokens.ActiveKeyId}'.");
        RuleForEach(o => o.AccessTokens.SigningKeys)
            .Must(k => Base64Url.TryDecode(k.Value, out var bytes) && bytes.Length >= 32)
            .WithMessage((_, k) => $"Forge:AccessTokens:SigningKeys:{k.Key} must be at least 32 base64url-encoded bytes.");

        RuleFor(o => o.Capacity.DatabaseSizeLimitMb).GreaterThanOrEqualTo(0)
            .WithMessage("Forge:Capacity:DatabaseSizeLimitMb must be 0 (off) or a positive number of MiB.");
        RuleFor(o => o.Capacity).Must(c => c.WarnPercent is >= 1 and <= 100 && c.LockPercent is >= 1 and <= 100 && c.WarnPercent < c.LockPercent)
            .WithMessage("Forge:Capacity:WarnPercent and LockPercent must be 1-100 with WarnPercent below LockPercent.");
        RuleFor(o => o.Capacity.CheckIntervalSeconds).InclusiveBetween(5, 3600)
            .WithMessage("Forge:Capacity:CheckIntervalSeconds must be 5-3600.");
        RuleFor(o => o.Capacity).Must(c => c.MaxConcurrentRequests >= 0 && c.QueueLimit >= 0)
            .WithMessage("Forge:Capacity:MaxConcurrentRequests and QueueLimit must not be negative.");
        RuleFor(o => o.RateLimits).Must(l => l.All.All(limit => limit is >= 1 and <= 1_000_000))
            .WithMessage("Forge:RateLimits values must be 1-1000000 requests a minute.");
        RuleFor(o => o.Mfa.KeyId).Matches(KeyIdPattern())
            .WithMessage("Forge:Mfa:KeyId must be 1-32 characters of letters, digits, '_' or '-'.");
        RuleForEach(o => o.Mfa.Keys)
            .Must(k => string.IsNullOrEmpty(k.Value) || BeA32ByteKey(k.Value))
            .WithMessage((_, k) => $"Forge:Mfa:Keys:{k.Key} must be 32 base64url-encoded bytes.");
        RuleFor(o => o.Mfa).Must(m => m.KeyId == "app" || (m.Keys.TryGetValue(m.KeyId, out var key) && BeA32ByteKey(key)))
            .WithMessage(o => $"Forge:Mfa:Keys must contain the active MFA key '{o.Mfa.KeyId}'.");

        RuleFor(o => o.Http.EdgeSecret).MinimumLength(32).When(o => !string.IsNullOrEmpty(o.Http.EdgeSecret))
            .WithMessage("Forge:Http:EdgeSecret must be at least 32 characters (the edge Worker's FORGE_EDGE_SECRET).");
        RuleForEach(o => o.Http.KnownProxies).Must(p => IPAddress.TryParse(p, out _))
            .WithMessage((_, p) => $"Forge:Http:KnownProxies entry '{p}' is not an IP address.");
        RuleForEach(o => o.Http.KnownNetworks).Must(n => IPNetwork.TryParse(n, out _))
            .WithMessage((_, n) => $"Forge:Http:KnownNetworks entry '{n}' is not a CIDR network.");
        RuleForEach(o => o.Http.AllowedOrigins).Must(origin => Uri.TryCreate(origin, UriKind.Absolute, out _))
            .WithMessage((_, origin) => $"Forge:Http:AllowedOrigins entry '{origin}' is not an absolute URL.");
    }

    private static bool BeA32ByteKey(string? value) => Base64Url.TryDecode(value, out var key) && key.Length == 32;

    [GeneratedRegex("^[a-zA-Z0-9_-]{1,32}$", RegexOptions.CultureInvariant)]
    private static partial Regex KeyIdPattern();
}

/// <summary>Runs a FluentValidation validator as an <see cref="IValidateOptions{TOptions}"/>.</summary>
public sealed class FluentValidateOptions<TOptions>(IValidator<TOptions> validator) : IValidateOptions<TOptions>
    where TOptions : class
{
    public ValidateOptionsResult Validate(string? name, TOptions options)
    {
        var result = validator.Validate(options);
        return result.IsValid
            ? ValidateOptionsResult.Success
            : ValidateOptionsResult.Fail(result.Errors.Select(e => e.ErrorMessage));
    }
}
