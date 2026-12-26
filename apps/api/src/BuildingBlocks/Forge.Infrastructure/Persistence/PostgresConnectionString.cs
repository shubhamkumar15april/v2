using System.Globalization;
using Npgsql;

namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Converts libpq/Node-style URIs (<c>postgresql://user:pass@host:port/db?sslmode=verify-full&amp;sslrootcert=/ca.pem</c>)
/// to Npgsql connection strings so existing <c>FORGE_DATABASE_URL</c> values work unchanged.
/// </summary>
public static class PostgresConnectionString
{
    /// <summary>
    /// Supabase's transaction pooler. Each transaction there may use another server connection, so nothing that belongs to
    /// a session (<c>SET</c>, session advisory locks, <c>DISCARD ALL</c>) works.
    /// </summary>
    public const int TransactionPoolerPort = 6543;

    /// <summary>Parses the connection of work that needs a session of its own: migrations and background jobs.</summary>
    public static NpgsqlConnectionStringBuilder ParseSession(string value, string setting)
    {
        var builder = Parse(value);
        return builder.Port != TransactionPoolerPort
            ? builder
            : throw new InvalidOperationException(
                $"{setting} must not use the transaction pooler (port {TransactionPoolerPort}): use the session pooler or a direct connection (port 5432).");
    }

    public static NpgsqlConnectionStringBuilder Parse(string value)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(value);
        var builder = ParseCore(value);

        // Forge never uses Kerberos. Without this, Npgsql probes GSSAPI encryption and fails to load
        // libgssapi_krb5 in chiseled containers (noisy, and a wasted handshake). An explicit setting still wins.
        if (!value.Contains("gss", StringComparison.OrdinalIgnoreCase))
        {
            builder.GssEncryptionMode = GssEncryptionMode.Disable;
        }

        return builder;
    }

    private static NpgsqlConnectionStringBuilder ParseCore(string value)
    {
        if (!value.StartsWith("postgres://", StringComparison.OrdinalIgnoreCase)
            && !value.StartsWith("postgresql://", StringComparison.OrdinalIgnoreCase))
        {
            return new NpgsqlConnectionStringBuilder(value);
        }

        var uri = new Uri(value);
        var builder = new NpgsqlConnectionStringBuilder
        {
            Host = uri.Host,
            Port = uri.IsDefaultPort || uri.Port <= 0 ? 5432 : uri.Port,
            Database = Uri.UnescapeDataString(uri.AbsolutePath.TrimStart('/')) is { Length: > 0 } db ? db : "postgres",
        };

        if (!string.IsNullOrEmpty(uri.UserInfo))
        {
            var separator = uri.UserInfo.IndexOf(':', StringComparison.Ordinal);
            builder.Username = Uri.UnescapeDataString(separator >= 0 ? uri.UserInfo[..separator] : uri.UserInfo);
            if (separator >= 0)
            {
                builder.Password = Uri.UnescapeDataString(uri.UserInfo[(separator + 1)..]);
            }
        }

        foreach (var pair in uri.Query.TrimStart('?').Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var equals = pair.IndexOf('=', StringComparison.Ordinal);
            var key = Uri.UnescapeDataString(equals >= 0 ? pair[..equals] : pair).ToLowerInvariant();
            var raw = equals >= 0 ? Uri.UnescapeDataString(pair[(equals + 1)..].Replace('+', ' ')) : string.Empty;
            switch (key)
            {
                case "sslmode":
                    builder.SslMode = raw.ToLowerInvariant() switch
                    {
                        "disable" => SslMode.Disable,
                        "allow" => SslMode.Allow,
                        "prefer" => SslMode.Prefer,
                        "require" => SslMode.Require,
                        "verify-ca" => SslMode.VerifyCA,
                        "verify-full" => SslMode.VerifyFull,
                        _ => throw new FormatException($"Unsupported sslmode '{raw}'."),
                    };
                    break;
                case "sslrootcert":
                    builder.RootCertificate = raw;
                    break;
                case "application_name":
                    builder.ApplicationName = raw;
                    break;
                case "connect_timeout":
                    builder.Timeout = int.Parse(raw, CultureInfo.InvariantCulture);
                    break;
                case "options":
                    builder.Options = raw;
                    break;
                default:
                    // Unknown libpq parameters (for example pgbouncer=true) are ignored, as node-postgres does.
                    break;
            }
        }

        return builder;
    }
}
