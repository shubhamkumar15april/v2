using NodaTime;

namespace Forge.Modules.Leads.Application.Leads;

public interface ILeadStore
{
    Task<List<LeadListItem>> ListAsync(LeadFilter filter, LeadCursor? after, int take, CancellationToken cancellationToken);

    Task<IReadOnlyDictionary<string, int>> FunnelAsync(string branchId, CancellationToken cancellationToken);

    /// <summary>The lead in the branch, or null; <paramref name="forUpdate"/> takes a row lock.</summary>
    Task<LeadRecord?> GetAsync(string id, string branchId, bool forUpdate, CancellationToken cancellationToken);

    Task<IReadOnlyList<LeadActivityItem>> ActivitiesAsync(string branchId, string leadId, CancellationToken cancellationToken);

    Task<IReadOnlyList<MatchingMember>> MatchingMembersAsync(string branchId, string phone, CancellationToken cancellationToken);

    Task InsertAsync(LeadSaved lead, string branchId, string? followUpOn, string ownerUserId, Instant createdAt, CancellationToken cancellationToken);

    Task UpdateAsync(LeadSaved lead, string? followUpOn, CancellationToken cancellationToken);

    Task MoveAsync(string id, string stage, string? lostReason, Instant? trialAt, CancellationToken cancellationToken);

    Task ConvertAsync(string id, string memberId, CancellationToken cancellationToken);

    Task InsertActivityAsync(string id, string branchId, string leadId, string type, string note, Instant occurredAt, string actorUserId, CancellationToken cancellationToken);
}

public sealed record LeadFilter(string BranchId, string? Stage, string? Source, string? OwnerId, bool FollowUpDue, string Today, string? Pattern);
