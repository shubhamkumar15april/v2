using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Organization.Application.Audit;

/// <summary>One audit event; metadata is the stored jsonb as text.</summary>
public sealed record AuditEventItem(
    string Id,
    string OccurredAt,
    string? ActorUserId,
    string? ActorName,
    string ActorRole,
    string Action,
    string EntityType,
    string EntityId,
    string MetadataJson,
    string RequestId);

/// <summary>GET /audit response.</summary>
public sealed record AuditEventPage(IReadOnlyList<AuditEventItem> Items, string? NextCursor);

/// <summary>Keyset position: the last row's time and id.</summary>
public sealed record AuditCursor(string OccurredAt, string Id);

/// <summary>Audit log filters; days are compared in the branch time zone.</summary>
public sealed record AuditFilter(string BranchId, string? ActorUserId, string? EntityType, string? FromDay, string? ToDay, string TimeZone, string? Pattern);

/// <summary>GET /audit (owners): the branch's audit log, newest first, filtered by actor, entity, days and text.</summary>
public sealed class ListAuditEvents(ICurrentSession currentSession, IBranchDirectory branches, IKeysetCursorCodec cursors, IOrganizationStore store)
{
    public async Task<AuditEventPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("from", "to", "actor", "entity", "q", "cursor", "limit");
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var fromDay = Input.QueryDay(Trimmed(query.Get("from")), "from");
        var toDay = Input.QueryDay(Trimmed(query.Get("to")), "to");
        var actorFilter = NullIfEmpty(query.Get("actor"));
        var entityFilter = NullIfEmpty(query.Get("entity"));
        var pattern = cursors.IlikePattern(query.Get("q"));
        var pageSize = Input.Limit(query.Get("limit"));
        var filterKey = cursors.FilterKey("audit", actorFilter, entityFilter, fromDay, toDay, pattern);
        var after = cursors.Decode<AuditCursor>(query.Get("cursor"), filterKey);
        var rows = await store.AuditAsync(
            new AuditFilter(actor.BranchId, actorFilter, entityFilter, fromDay, toDay, branch.TimeZone, pattern), after, pageSize + 1, cancellationToken)
            .ConfigureAwait(false);
        var page = cursors.Finalize(rows, pageSize, filterKey, row => new AuditCursor(row.OccurredAt, row.Id));
        return new AuditEventPage(page.Items, page.NextCursor);
    }

    private static string? Trimmed(string? value) => value is null ? null : Input.JsTrim(value);

    private static string? NullIfEmpty(string? value) => string.IsNullOrEmpty(value) ? null : value;
}
