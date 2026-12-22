using System.Text.Json;

namespace Forge.Modules.Workspaces.Application;

/// <summary>A screen read composed of existing GET operations (workspaces.ts).</summary>
/// <param name="Key">The property in the combined body.</param>
/// <param name="Path">The feed's route template under <c>/api/v1</c>; <c>{id}</c> takes the workspace's own id.</param>
/// <param name="Query">Fixed query parameters (clients cannot name feeds or pass their own).</param>
/// <param name="Required">A required feed's error fails the whole response; optional feeds fail soft.</param>
public sealed record WorkspaceFeed(string Key, string Path, IReadOnlyDictionary<string, string>? Query = null, bool Required = false);

/// <summary>Overview screen in one request.</summary>
public sealed record OverviewWorkspace(
    JsonElement? Overview,
    JsonElement? Insights,
    JsonElement? Renewals,
    JsonElement? OpenInvoices,
    JsonElement? Classes,
    JsonElement? Plans,
    JsonElement? Audit,
    IReadOnlyList<string> Unavailable);

/// <summary>Member screen in one request.</summary>
public sealed record MemberWorkspace(
    JsonElement? Member,
    JsonElement? Trainers,
    JsonElement? Plans,
    JsonElement? MessagingConsent,
    JsonElement? Biometrics,
    JsonElement? BiometricMappings,
    IReadOnlyList<string> Unavailable);

public static class WorkspaceFeeds
{
    public static readonly IReadOnlyList<WorkspaceFeed> Overview =
    [
        new("overview", "/overview", Required: true),
        new("insights", "/insights/summary", new Dictionary<string, string> { ["period"] = "30d" }),
        new("renewals", "/members", new Dictionary<string, string> { ["renewalDue"] = "true", ["limit"] = "10" }),
        new("openInvoices", "/invoices", new Dictionary<string, string> { ["status"] = "open", ["limit"] = "20" }),
        new("classes", "/classes"),
        new("plans", "/plans"),
        new("audit", "/audit", new Dictionary<string, string> { ["limit"] = "6" }),
    ];

    /// <summary>The biometric mapping feed's <c>memberId</c> query is the workspace's own id.</summary>
    public static readonly IReadOnlyList<WorkspaceFeed> Member =
    [
        new("member", "/members/{id}", Required: true),
        new("trainers", "/trainers"),
        new("plans", "/plans"),
        new("messagingConsent", "/members/{id}/messaging-consent"),
        new("biometrics", "/integrations/biometrics"),
        new("biometricMappings", "/integrations/biometrics/mappings", new Dictionary<string, string> { ["memberId"] = "{id}" }),
    ];
}
