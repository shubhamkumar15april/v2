using System.ComponentModel.DataAnnotations;

namespace Forge.Infrastructure.Options;

/// <summary>Root Forge configuration (section <c>Forge</c>). Environment variables map with <c>Forge__…</c>.</summary>
public sealed class ForgeOptions
{
    public const string SectionName = "Forge";

    /// <summary>32 random bytes, base64url (<c>FORGE_APP_SECRET</c>). Shared with the TypeScript BFF during coexistence.</summary>
    [Required]
    public string AppSecret { get; set; } = string.Empty;

    [Required]
    public SessionOptions Session { get; set; } = new();

    [Required]
    public HttpOptions Http { get; set; } = new();

    [Required]
    public DatabaseOptions Database { get; set; } = new();

    [Required]
    public SupabaseOptions Supabase { get; set; } = new();

    [Required]
    public AccessTokenOptions AccessTokens { get; set; } = new();

    [Required]
    public MfaOptions Mfa { get; set; } = new();
}

public sealed class SessionOptions
{
    /// <summary>Sliding idle timeout (<c>FORGE_SESSION_IDLE_MINUTES</c>, default 30).</summary>
    [Range(1, 24 * 60)]
    public int IdleMinutes { get; set; } = 30;

    /// <summary>Absolute lifetime (<c>FORGE_SESSION_ABSOLUTE_HOURS</c>, default 12).</summary>
    [Range(1, 24 * 30)]
    public int AbsoluteHours { get; set; } = 12;
}

public sealed class HttpOptions
{
    /// <summary>Trust <c>X-Forwarded-*</c> from the reverse proxy (<c>FORGE_TRUST_PROXY</c>).</summary>
    public bool TrustProxy { get; set; }

    /// <summary>Extra origins accepted for writes (<c>FORGE_ALLOWED_ORIGINS</c>).</summary>
    public IList<string> AllowedOrigins { get; } = [];

    /// <summary>Known proxy IPs for ASP.NET Core forwarded-headers processing.</summary>
    public IList<string> KnownProxies { get; } = [];

    /// <summary>Known proxy networks in CIDR notation (for example the Docker bridge network).</summary>
    public IList<string> KnownNetworks { get; } = [];
}

public sealed class DatabaseOptions
{
    /// <summary>Restricted runtime connection (<c>forge_runtime</c>). URI or Npgsql keyword format.</summary>
    [Required]
    public string Runtime { get; set; } = string.Empty;

    /// <summary>Restricted CSV importer connection (<c>forge_importer</c>). Optional until the Imports module is enabled.</summary>
    public string? Importer { get; set; }

    /// <summary>Background job connection (<c>forge_jobs</c>); falls back to <see cref="Runtime"/>.</summary>
    public string? Jobs { get; set; }

    /// <summary>Migration/operator connection (<c>forge_migrator</c>). Used only by Forge.Tools.</summary>
    public string? Migrator { get; set; }

    /// <summary>Maximum pool size (<c>FORGE_DB_POOL_MAX</c>). Null applies the TypeScript default (6 on port 5432, else 15).</summary>
    [Range(2, 100)]
    public int? PoolMax { get; set; }

    /// <summary>Per-command timeout in milliseconds (<c>FORGE_DB_QUERY_TIMEOUT_MS</c>, default 15000).</summary>
    [Range(1000, 120000)]
    public int QueryTimeoutMs { get; set; } = 15000;
}

public sealed class SupabaseOptions
{
    /// <summary>
    /// When true, sessions must also carry a valid Supabase Auth session (<c>forge_auth</c> cookies), exactly like the
    /// TypeScript BFF. Required while the Next BFF still issues sessions; disabled after the Identity cutover.
    /// </summary>
    public bool RequireAuthBinding { get; set; } = true;

    public Uri? Url { get; set; }

    public string? PublishableKey { get; set; }

    /// <summary>Auth cookie base name used by @supabase/ssr in the BFF.</summary>
    public string AuthCookieName { get; set; } = "forge_auth";
}

public sealed class AccessTokenOptions
{
    /// <summary>
    /// Issue and accept the short-lived <c>forge_access</c> JWT cookie. Off during coexistence (the BFF does not know it).
    /// </summary>
    public bool Enabled { get; set; }

    public string Issuer { get; set; } = "forge";

    public string Audience { get; set; } = "forge-web";

    [Range(1, 60)]
    public int LifetimeMinutes { get; set; } = 10;

    /// <summary>How long a JWT-authenticated session may be served from cache before the session row is re-checked.</summary>
    [Range(0, 60)]
    public int SessionRecheckSeconds { get; set; } = 30;

    /// <summary>Signing key id currently used for new tokens.</summary>
    public string ActiveKeyId { get; set; } = "jwt-v1";

    /// <summary>Key ring: key id → base64url key of at least 32 bytes.</summary>
    public IDictionary<string, string> SigningKeys { get; } = new Dictionary<string, string>(StringComparer.Ordinal);
}

public sealed class MfaOptions
{
    /// <summary>Key id used for new MFA envelopes (<c>FORGE_MFA_KEY_ID</c>); <c>app</c> means <see cref="ForgeOptions.AppSecret"/>.</summary>
    public string KeyId { get; set; } = "app";

    /// <summary>Key ring (<c>FORGE_MFA_KEYS</c>): key id → base64url 32-byte key.</summary>
    public IDictionary<string, string> Keys { get; } = new Dictionary<string, string>(StringComparer.Ordinal);
}
