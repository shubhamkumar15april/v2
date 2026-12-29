using System.Collections.Frozen;
using Forge.Infrastructure.Options;
using Forge.Modularity;

namespace Forge.Api.Pipeline;

/// <summary>
/// Which request limit an operation falls under and what it costs its branch. The limits themselves are
/// <see cref="RateLimitOptions"/>. Mirrors api/rate-policy.ts; the contract carries the class of every operation
/// (<c>x-forge-rate-limit</c>) and the defaults (<c>x-forge-rate-limits</c>), and both backends are tested against it.
/// </summary>
public static class RatePolicy
{
    public const string Authentication = "authentication";
    public const string Read = "read";
    public const string Search = "search";
    public const string Write = "write";
    public const string Payment = "payment";
    public const string Export = "export";
    public const string Webhook = "webhook";
    public const string ApiKey = "apiKey";
    public const string None = "none";

    /// <summary>Writes that move money or sell a membership.</summary>
    private static readonly FrozenSet<string> Payments = new[]
    {
        "POST /approvals/{id}/decision",
        "POST /enrollments",
        "POST /invoices/{id}/online-payment",
        "POST /memberships/{id}/change-plan",
        "POST /memberships/{id}/renew",
        "POST /payments",
        "POST /payments/{id}/refunds",
        "POST /refund-requests/{id}/decision",
        "POST /sales",
    }.ToFrozenSet(StringComparer.Ordinal);

    /// <summary>Operations that read or change a large part of a branch at once.</summary>
    private static readonly FrozenSet<string> Heavy = new[]
    {
        "GET /branches/overview",
        "GET /insights/summary",
        "GET /members/{id}/export",
        "GET /portal/member/export",
        "GET /privacy-exports/{token}",
        "GET /reports/{name}",
        "POST /admin/reconciliation-incidents/run",
        "POST /billing/overdue-reminders",
        "POST /imports/members/preview",
        "POST /imports/{id}/apply",
        "POST /integrations/biometrics/devices/sync",
        "POST /integrations/biometrics/punches/ingest",
        "POST /integrations/biometrics/reconcile-all",
        "POST /integrations/reminders/dispatch",
        "POST /members/{id}/privacy-export",
        "POST /renewals/auto-run",
    }.ToFrozenSet(StringComparer.Ordinal);

    public static string ClassOf(string method, string routePath, ForgeAccess access)
    {
        ArgumentNullException.ThrowIfNull(routePath);
        ArgumentNullException.ThrowIfNull(access);
        if (routePath == "/health")
        {
            return None;
        }

        if (access.IsPublic)
        {
            if (routePath.StartsWith("/auth/", StringComparison.Ordinal) || routePath.StartsWith("/setup", StringComparison.Ordinal))
            {
                return Authentication;
            }

            if (routePath.StartsWith("/webhooks/", StringComparison.Ordinal))
            {
                return Webhook;
            }
        }

        var operation = $"{method} {routePath}";
        return Payments.Contains(operation) ? Payment : Heavy.Contains(operation) ? Export : HttpMethods.IsGet(method) ? Read : Write;
    }

    /// <summary>A list read with a search text costs more than one without.</summary>
    public static string ForRequest(string rateClass, IQueryCollection query)
    {
        ArgumentNullException.ThrowIfNull(query);
        return rateClass == Read && !string.IsNullOrWhiteSpace(query["q"].FirstOrDefault()) ? Search : rateClass;
    }

    /// <summary>What one request of a class takes from its branch's budget.</summary>
    public static int TenantUnits(string rateClass) => rateClass switch
    {
        Read => 1,
        Search => 3,
        Write or Payment => 2,
        Export => 20,
        _ => 0,
    };

    /// <summary>Work that must go on when a branch has used its budget: only reads and heavy work wait.</summary>
    public static bool YieldsToTenant(string rateClass) => rateClass is Read or Search or Export;

    /// <summary>The limit a minute; a class without one of its own counts as a read.</summary>
    public static int Limit(RateLimitOptions limits, string name)
    {
        ArgumentNullException.ThrowIfNull(limits);
        return name switch
        {
            Authentication => limits.Authentication,
            Search => limits.Search,
            Write => limits.Write,
            Payment => limits.Payment,
            Export => limits.Export,
            Webhook => limits.Webhook,
            ApiKey => limits.ApiKey,
            _ => limits.Read,
        };
    }
}
