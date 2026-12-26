using System.Text.Json;

namespace Forge.Modules.Workspaces.Application;

/// <summary>Enroll and pay in one request (workspaces.ts): the one page that is not about a list or record of its own.</summary>
public sealed record EnrollWorkspace(JsonElement? Plans, JsonElement? Trainers, JsonElement? Member, JsonElement? Lead, IReadOnlyList<string> Unavailable)
{
    public static readonly IReadOnlyList<PageFeed> Feeds =
    [
        new("plans", "/plans", Required: true),
        new("trainers", "/trainers", Required: true),
        new("member", "/members/{id}", Id: static (query, _) => query("memberId") is { Length: > 0 } id ? id : null),
        new("lead", "/leads/{id}", Id: static (query, _) => query("leadId") is { Length: > 0 } id ? id : null),
    ];
}
