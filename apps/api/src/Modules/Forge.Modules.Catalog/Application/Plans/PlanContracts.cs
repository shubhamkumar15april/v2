using System.Text.Json;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary>A plan's own row, without its versions; returned by <c>PATCH /plans/{id}</c>. The version is also the ETag.</summary>
public sealed record PlanRecord(string Id, string Name, string Description, bool Active, int Version);

/// <summary>
/// One row of <c>GET /plans</c>. <see cref="Versions"/> is the <c>jsonb_agg</c> array exactly as PostgreSQL builds it,
/// so the response matches the BFF byte for byte (including jsonb key order).
/// </summary>
public sealed record PlanListItem(string Id, string Name, string Description, bool Active, int Version, JsonElement Versions);

public sealed record PlanPage(IReadOnlyList<PlanListItem> Items, string? NextCursor);

/// <summary>Keyset of the plan list: name, then id.</summary>
public sealed record PlanCursor(string Name, string Id);

/// <summary>The first version as echoed by <c>POST /plans</c>.</summary>
public sealed record PlanVersionSummary(string Id, int VersionNo, long DurationDays, long PriceMinor, string Currency);

/// <summary><c>POST /plans</c> (201).</summary>
public sealed record PlanCreated(string Id, string Name, bool Active, int Version, PlanVersionSummary CurrentVersion);

/// <summary>A new price version as written (<c>POST /plans/{id}/versions</c>, 201).</summary>
public sealed record PlanVersionCreated(
    string Id, string PlanId, int VersionNo, long DurationDays, long PriceMinor, string Currency, bool FreezeAllowed, long MaxFreezeDays, string EffectiveFrom);
