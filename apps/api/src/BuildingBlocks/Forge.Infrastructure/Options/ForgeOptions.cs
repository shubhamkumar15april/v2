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

    public HealthOptions Health { get; set; } = new();

    /// <summary>Capacity thresholds: warn, then pause writes (read-only) before the database or server is overrun.</summary>
    public CapacityOptions Capacity { get; set; } = new();

    public RateLimitOptions RateLimits { get; set; } = new();
}

/// <summary>
/// <c>Forge:RateLimits</c>: requests a minute for each class of operation (<c>FORGE_RATE_LIMITS</c> in the BFF, same
/// defaults). Authentication and webhooks count per client address, the others per session.
/// </summary>
public sealed class RateLimitOptions
{
    public int Authentication { get; set; } = 30;

    public int Read { get; set; } = 180;

    public int Search { get; set; } = 120;

    public int Write { get; set; } = 60;

    public int Payment { get; set; } = 30;

    public int Export { get; set; } = 20;

    public int Webhook { get; set; } = 300;

    /// <summary>Units a branch may use a minute in this process, so one branch cannot take the server from the others.</summary>
    public int Tenant { get; set; } = 6000;

    /// <summary>The most any API key may send, checked before the database (the key's own limit is lower).</summary>
    public int ApiKey { get; set; } = 600;

    internal IEnumerable<int> All => [Authentication, Read, Search, Write, Payment, Export, Webhook, Tenant, ApiKey];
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

    /// <summary>
    /// Production acknowledgement that TrustProxy without KnownProxies/KnownNetworks is safe because the API port is reachable
    /// only from the proxy. Without it the API refuses to start in that configuration.
    /// </summary>
    public bool AllowAnyProxy { get; set; }

    /// <summary>
    /// Shared secret the Cloudflare edge Worker sends as <c>X-Forge-Edge</c> (its <c>FORGE_EDGE_SECRET</c>). When set,
    /// <c>/api/v1</c> requests without it get 403, so the API cannot be called around the edge. Leave empty for LAN
    /// installs served by nginx or Caddy.
    /// </summary>
    public string? EdgeSecret { get; set; }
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

    /// <summary>Service-role secret for the Auth admin API (portal identity erasure). Never sent to browsers.</summary>
    public string? SecretKey { get; set; }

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

public sealed class HealthOptions
{
    /// <summary>Key id used for new health-data envelopes (<c>FORGE_HEALTH_KEY_ID</c>); <c>app</c> derives from <see cref="ForgeOptions.AppSecret"/>.</summary>
    public string KeyId { get; set; } = "app";

    /// <summary>Key ring (<c>FORGE_HEALTH_KEYS</c>): key id → base64url 32-byte key.</summary>
    public IDictionary<string, string> Keys { get; } = new Dictionary<string, string>(StringComparer.Ordinal);
}

/// <summary>
/// <c>Forge:Capacity</c>. Above <see cref="WarnPercent"/> the API warns (logs, metrics, <c>X-Forge-Capacity</c> header);
/// at <see cref="LockPercent"/> of the database size limit, on a manual lock, or when the database itself is read-only,
/// writes are refused with 503 <c>service-paused</c> while reads keep working, so data cannot be corrupted or lost by
/// a full disk. Requests beyond <see cref="MaxConcurrentRequests"/> plus <see cref="QueueLimit"/> get 503 at once.
/// </summary>
public sealed class CapacityOptions
{
    /// <summary>Database size budget in MiB (for example 500 on the Supabase free plan); 0 turns the size check off.</summary>
    public int DatabaseSizeLimitMb { get; set; }

    /// <summary>Percent of a limit at which the API starts warning.</summary>
    public int WarnPercent { get; set; } = 80;

    /// <summary>Percent of the database size limit at which writes are paused.</summary>
    public int LockPercent { get; set; } = 95;

    /// <summary>Manual write lock (<c>FORGE_WRITE_LOCK</c>): maintenance, incident response or a restore in progress.</summary>
    public bool WriteLock { get; set; }

    /// <summary>Seconds between samples of the database size, connections and read-only flag.</summary>
    public int CheckIntervalSeconds { get; set; } = 30;

    /// <summary>Requests processed at once; 0 turns load shedding off.</summary>
    public int MaxConcurrentRequests { get; set; } = 256;

    /// <summary>Requests that may wait for a slot before new ones are refused.</summary>
    public int QueueLimit { get; set; } = 128;
}
