using System.Text.Json;

namespace Forge.Modules.Workspaces.Application;

/// <summary>What a page's own read can <c>include</c>.</summary>
/// <param name="SchemaName">The contract's name for the shape of <c>included</c>.</param>
/// <param name="Feeds">The parts, in the order they are read.</param>
/// <param name="Accepts">Query parameters that only the parts use, kept from the page's own read.</param>
/// <param name="InParts">Send each part as soon as it is read, for the pages whose screens show them one by one.</param>
public sealed record PageInclude(string SchemaName, IReadOnlyList<PageFeed> Feeds, IReadOnlyList<string> Accepts, bool InParts = false);

/// <summary>What each page's read can include, by the read's path. The same table as <c>pageIncludes</c> in page-includes.ts.</summary>
public static class PageIncludes
{
    private static readonly PageFeed Trainers = new("trainers", "/trainers");
    private static readonly PageFeed Plans = new("plans", "/plans");
    private static readonly PageFeed Biometrics = new("biometrics", "/integrations/biometrics");
    private static readonly PageFeed StaffNames = new("staff", "/users", Query(("limit", "100")));

    /// <summary>What the gym desk shows beside its counters. The app start can bring it too, so opening the app there is one request.</summary>
    private static readonly PageFeed[] Home =
    [
        new("insights", "/insights/summary", Query(("period", "30d"))),
        new("renewals", "/members", Query(("renewalDue", "true"), ("limit", "10"))),
        new("classes", "/classes"),
        new("audit", "/audit", Query(("limit", "20"))),
    ];

    public static readonly IReadOnlyDictionary<string, PageInclude> ByPath = new Dictionary<string, PageInclude>(StringComparer.Ordinal)
    {
        // The app start. Signed out, or with a temporary password, only the session comes back.
        ["/session"] = Page(
            "SessionIncludedDto",
            [
                new("branches", "/branches"),
                new("preferences", "/me/preferences"),
                new("overview", "/overview"),
                new("alerts", "/alerts"),
                .. Home,
            ]) with
        { InParts = true },
        ["/overview"] = Page("OverviewIncludedDto", Home) with { InParts = true },
        ["/members"] = Page("MembersIncludedDto", Trainers, new("overview", "/overview")),
        ["/members/{id}"] = Page(
            "MemberIncludedDto",
            Trainers,
            Plans,
            Biometrics,
            new("biometricMappings", "/integrations/biometrics/mappings", Query(("memberId", "{id}")))),
        ["/attendance"] = Page("AttendanceIncludedDto", Biometrics, new("members", "/members", Query(("limit", "6")))),
        ["/integrations/biometrics/punches"] = Page("PunchesIncludedDto", Biometrics),
        ["/classes"] = Page("ClassesIncludedDto", Trainers),
        ["/renewals"] = Page("RenewalsIncludedDto", new PageFeed("inactive", "/members/inactive", Query(("days", "14"), ("limit", "50")))),
        ["/maintenance"] = Page("AssetsIncludedDto", new("assets", "/assets", Query(("limit", "200"))), StaffNames),
        ["/shifts"] = Page("ShiftsIncludedDto", StaffNames),
        ["/organization"] = Page(
            "OrganizationIncludedDto",
            new("assignments", "/role-assignments", Query(("limit", "50"))),
            new("invitations", "/invitations", Query(("status", "open"), ("limit", "50")))),
        ["/trainers/{id}"] = Page(
            "TrainerIncludedDto",
            new("members", "/members", Query(("trainerId", "{id}"), ("limit", "50"))),
            new("classes", "/classes", Query(("trainerId", "{id}")))),
        ["/portal"] = Page(
            "PortalIncludedDto",
            new("workouts", "/members/{id}/workout-plans", Id: PortalMemberId),
            new("assessments", "/members/{id}/assessments", Id: PortalMemberId)) with
        { Accepts = ["memberId"] },
    };

    private static PageInclude Page(string schemaName, params PageFeed[] feeds) => new(schemaName, feeds, []);

    private static Dictionary<string, string> Query(params (string Name, string Value)[] values) =>
        values.ToDictionary(v => v.Name, v => v.Value, StringComparer.Ordinal);

    /// <summary>The member a health page opens with: a member's own record, else the one asked for or the trainer's first.</summary>
    private static string? PortalMemberId(Func<string, string?> query, JsonElement page)
    {
        if (page.GetProperty("member") is { ValueKind: JsonValueKind.Object } member)
        {
            return member.GetProperty("member").GetProperty("id").GetString();
        }

        if (page.GetProperty("trainer") is not { ValueKind: JsonValueKind.Object } trainer)
        {
            return null;
        }

        var assigned = trainer.GetProperty("assignedMembers").EnumerateArray().Select(m => m.GetProperty("id").GetString()).ToList();
        var wanted = query("memberId");
        return wanted is not null && assigned.Contains(wanted) ? wanted : assigned.FirstOrDefault();
    }
}
