using System.Text.Json;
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
    string RequestId,
    string? IpAddress,
    string BranchId,
    string BranchName);

/// <summary>GET /audit response.</summary>
public sealed record AuditEventPage(IReadOnlyList<AuditEventItem> Items, string? NextCursor);

/// <summary>Keyset position: the last row's time and id.</summary>
public sealed record AuditCursor(string OccurredAt, string Id);

/// <summary>Audit log filters; days are compared in the branch time zone.</summary>
public sealed record AuditFilter(
    IReadOnlyList<string> BranchIds, string? ActorUserId, string? EntityType, string? FromDay, string? ToDay, string TimeZone, string? Pattern);

/// <summary>
/// GET /audit (owners): the branch's audit log, or with <c>scope=organization</c> that of every branch where the person may
/// read it, newest first, filtered by actor, entity, days and text.
/// </summary>
public sealed class ListAuditEvents(ICurrentSession currentSession, IKeysetCursorCodec cursors, IRoleAssignments assignments, IOrganizationStore store)
{
    public async Task<AuditEventPage> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("from", "to", "actor", "entity", "q", "scope", "cursor", "limit");
        var actor = currentSession.Require();
        var fromDay = Input.QueryDay(Trimmed(query.Get("from")), "from");
        var toDay = Input.QueryDay(Trimmed(query.Get("to")), "to");
        var actorFilter = NullIfEmpty(query.Get("actor"));
        var entityFilter = NullIfEmpty(query.Get("entity"));
        var pattern = cursors.IlikePattern(query.Get("q"));
        var pageSize = Input.Limit(query.Get("limit"));
        var everywhere = Input.Choice(JsonSerializer.SerializeToElement(query.Get("scope") ?? "branch"), "scope", ["branch", "organization"]) != "branch";
        // Each branch where the person may read its log, never one they only work in.
        var branchIds = everywhere ? await assignments.BranchesWhereAsync("audit.read", cancellationToken).ConfigureAwait(false) : [actor.BranchId];
        var filterKey = cursors.FilterKey("audit", actorFilter, entityFilter, fromDay, toDay, pattern, everywhere);
        var after = cursors.Decode<AuditCursor>(query.Get("cursor"), filterKey);
        var rows = await store.AuditAsync(
            new AuditFilter(branchIds, actorFilter, entityFilter, fromDay, toDay, actor.BranchTimeZone, pattern), after, pageSize + 1, cancellationToken)
            .ConfigureAwait(false);
        var page = cursors.Finalize(rows, pageSize, filterKey, row => new AuditCursor(row.OccurredAt, row.Id));
        return new AuditEventPage(page.Items, page.NextCursor);
    }

    private static string? Trimmed(string? value) => value is null ? null : Input.JsTrim(value);

    private static string? NullIfEmpty(string? value) => string.IsNullOrEmpty(value) ? null : value;
}
