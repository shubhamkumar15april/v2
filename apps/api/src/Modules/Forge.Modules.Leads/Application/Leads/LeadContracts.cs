namespace Forge.Modules.Leads.Application.Leads;

/// <summary>One row of <c>GET /leads</c>.</summary>
public sealed record LeadListItem(
    string Id, string FirstName, string LastName, string Phone, string? Email, string Source, string Stage, string? FollowUpOn,
    string? OwnerUserId, string? ConvertedMemberId, int Version, string CreatedAt);

/// <summary><c>GET /leads</c>: a keyset page plus the branch-wide count per stage.</summary>
public sealed record LeadPage(IReadOnlyList<LeadListItem> Items, IReadOnlyDictionary<string, int> Funnel, string? NextCursor);

public sealed record LeadCursor(string CreatedAt, string Id);

/// <summary>A lead row as the detail and write paths read it.</summary>
public sealed record LeadRecord(
    string Id, string FirstName, string LastName, string Phone, string? Email, string Source, string Stage, string? FollowUpOn,
    string? OwnerUserId, string? ConvertedMemberId, int Version, string? LostReason, string? TrialAt);

public sealed record LeadActivityItem(string Id, string Type, string Note, string OccurredAt, string? ActorUserId);

public sealed record MatchingMember(string Id, string MemberCode, string DisplayName);

/// <summary><c>GET /leads/{id}</c>.</summary>
public sealed record LeadDetail(
    string Id, string FirstName, string LastName, string Phone, string? Email, string Source, string Stage, string? FollowUpOn,
    string? OwnerUserId, string? ConvertedMemberId, int Version, string? LostReason, string? TrialAt,
    IReadOnlyList<LeadActivityItem> Activities, IReadOnlyList<MatchingMember> MatchingExistingMembers);

/// <summary>A lead as created (201) or updated (200); the version is also the ETag.</summary>
public sealed record LeadSaved(string Id, string FirstName, string LastName, string Phone, string? Email, string Source, string Stage, int Version);

/// <summary><c>POST /leads/{id}/stage</c>.</summary>
public sealed record LeadStageChanged(string Id, string Stage, int Version);

/// <summary>An activity as recorded (<c>POST /leads/{id}/activities</c>, 201).</summary>
public sealed record LeadActivityCreated(string Id, string Type, string Note, string OccurredAt);

/// <summary><c>POST /leads/{id}/convert</c>.</summary>
public sealed record LeadConverted(string LeadId, string MemberId, bool LinkedExisting);
