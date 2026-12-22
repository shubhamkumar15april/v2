using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary>
/// <c>GET /leads</c> (desk): newest first with stage, source, owner, follow-up-due and text filters, signed keyset
/// cursors, and the funnel (lead count per stage for the whole branch).
/// </summary>
public sealed class ListLeads(ICurrentSession currentSession, IBranchDirectory branches, IKeysetCursorCodec cursors, ILeadStore store, IClock clock)
{
    public async Task<LeadPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("stage", "source", "ownerId", "followUpDue", "q", "cursor", "limit");
        currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var stage = NullIfEmpty(query.Get("stage"));
        var source = NullIfEmpty(query.Get("source"));
        var ownerId = NullIfEmpty(query.Get("ownerId"));
        var due = string.Equals(query.Get("followUpDue")?.ToLowerInvariant(), "true", StringComparison.Ordinal);
        var pattern = cursors.IlikePattern(query.Get("q"));
        var pageSize = Input.Limit(query.Get("limit"));
        var filterKey = cursors.FilterKey("leads", stage, source, ownerId, due, pattern);
        var after = cursors.Decode<LeadCursor>(query.Get("cursor"), filterKey);

        var today = GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant());
        var rows = await store.ListAsync(new LeadFilter(branch.Id, stage, source, ownerId, due, today, pattern), after, pageSize + 1, cancellationToken)
            .ConfigureAwait(false);
        var page = cursors.Finalize(rows, pageSize, filterKey, row => new LeadCursor(row.CreatedAt, row.Id));
        var funnel = await store.FunnelAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        return new LeadPage(page.Items, funnel, page.NextCursor);
    }

    private static string? NullIfEmpty(string? value) => string.IsNullOrEmpty(value) ? null : value;
}
