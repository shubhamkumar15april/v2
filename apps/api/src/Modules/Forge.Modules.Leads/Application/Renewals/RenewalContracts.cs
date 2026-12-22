using System.Text.Json;

namespace Forge.Modules.Leads.Application.Renewals;

/// <summary>
/// One row of <c>GET /renewals</c>. <see cref="OpenFollowUp"/> is the <c>jsonb_build_object</c> PostgreSQL returns
/// (null when no follow-up is open), passed through unchanged.
/// </summary>
public sealed record RenewalItem(
    string MembershipId, string MemberId, string MemberCode, string MemberName, string StartDate, string EndDate, string Status, JsonElement? OpenFollowUp);

public sealed record RenewalPage(IReadOnlyList<RenewalItem> Items, string? NextCursor);

public sealed record RenewalCursor(string EndDate, string Id);

/// <summary><c>POST /memberships/{id}/follow-ups</c> (201).</summary>
public sealed record FollowUpCreated(string Id, string MembershipId, string Status, string Outcome, string Note);

/// <summary><c>POST /memberships/{id}/follow-ups/{followUpId}/close</c>.</summary>
public sealed record FollowUpClosed(string Id, string MembershipId, string Status, string? ClosedAt);
