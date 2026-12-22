using System.Text.Json;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary>A plan's own row; returned by <c>PATCH /plans/{id}</c>. The version is also the ETag.</summary>
public sealed record PlanRecord(string Id, string Name, string Description, bool Active, int Version);

/// <summary>
/// One row of <c>GET /plans</c>. <see cref="Versions"/> is the <c>jsonb_agg</c> array exactly as PostgreSQL builds it,
/// so the response matches the BFF byte for byte (including jsonb key order).
/// </summary>
public sealed record PlanListItem(string Id, string Name, string Description, bool Active, int Version, JsonElement Versions);

public sealed record PlanPage(IReadOnlyList<PlanListItem> Items, string? NextCursor);

/// <summary>A price version as read back from <c>forge.plan_versions</c> (<c>price_minor::float8</c>).</summary>
public sealed record PlanVersionItem(
    string Id, int VersionNo, int DurationDays, double PriceMinor, string Currency, bool FreezeAllowed, int MaxFreezeDays, string EffectiveFrom);

/// <summary><c>GET /plans/{id}</c>: the plan with every version, oldest first.</summary>
public sealed record PlanDetail(string Id, string Name, string Description, bool Active, int Version, IReadOnlyList<PlanVersionItem> Versions);

/// <summary>The first version as echoed by <c>POST /plans</c>.</summary>
public sealed record PlanVersionSummary(string Id, int VersionNo, long DurationDays, long PriceMinor, string Currency);

/// <summary><c>POST /plans</c> (201).</summary>
public sealed record PlanCreated(string Id, string Name, bool Active, int Version, PlanVersionSummary CurrentVersion);

/// <summary>A new price version as written (<c>POST /plans/{id}/versions</c>, 201).</summary>
public sealed record PlanVersionCreated(
    string Id, string PlanId, int VersionNo, long DurationDays, long PriceMinor, string Currency, bool FreezeAllowed, long MaxFreezeDays, string EffectiveFrom);

/// <summary><c>POST /plans/{id}/archive</c>.</summary>
public sealed record PlanArchived(string Id, bool Active);
