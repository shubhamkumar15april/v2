using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Billing.Application.Reconciliation;

public sealed record ReconciliationIncident(
    string Id, string DetectedAt, string Category, string EntityType, string EntityId, string DetailsJson, string Status, string? ResolutionNote);

public sealed record ReconciliationIncidentPage(IReadOnlyList<ReconciliationIncident> Items, string? NextCursor);

/// <summary>Keyset of the incident list: newest first, then id.</summary>
public sealed record ReconciliationIncidentCursor(string DetectedAt, string Id);

public sealed record ReconciliationRun(int DetectedCount);

public sealed record ReconciliationIncidentResolved(string Id, string Status, string? ResolutionNote);

public interface IReconciliationIncidentStore
{
    Task<IReadOnlyList<ReconciliationIncident>> ListAsync(string branchId, ReconciliationIncidentCursor? after, int take, CancellationToken cancellationToken);

    Task<ReconciliationIncidentResolved?> ResolveAsync(string id, string branchId, string userId, string note, CancellationToken cancellationToken);

    /// <summary>Whether the incident exists in the branch, whatever its status.</summary>
    Task<bool> ExistsAsync(string id, string branchId, CancellationToken cancellationToken);
}

/// <summary>
/// <c>/admin/reconciliation-incidents</c> (privacy.ts, owners): the incidents, newest first, an on-demand
/// <see cref="ReconcileLedgers"/> run, and resolving an incident with a note.
/// </summary>
public sealed class ReconciliationIncidents(
    ICurrentSession currentSession, IReconciliationIncidentStore store, ReconcileLedgers reconcile, IRequestThrottle throttle, IUnitOfWork unitOfWork,
    IAuditWriter audit, IKeysetCursorCodec cursors)
{
    public async Task<ReconciliationIncidentPage> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("cursor", "limit");
        var pageSize = Input.Limit(query.Get("limit"), 100, 200);
        var filterKey = cursors.FilterKey("reconciliation-incidents");
        var after = cursors.Decode<ReconciliationIncidentCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListAsync(currentSession.Require().BranchId, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new ReconciliationIncidentCursor(row.DetectedAt, row.Id));
        return new ReconciliationIncidentPage(page.Items, page.NextCursor);
    }

    public async Task<ReconciliationRun> RunAsync(CancellationToken cancellationToken)
    {
        var branchId = currentSession.Require().BranchId;
        await throttle.HitAsync("reconciliation-run", branchId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var detected = await reconcile.ExecuteAsync(branchId, ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "reconciliation.run", "branch", branchId, new Dictionary<string, object?> { ["detectedCount"] = detected }, cancellationToken: ct)
                        .ConfigureAwait(false);
                    return new ReconciliationRun(detected);
                },
                cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task<ReconciliationIncidentResolved> ResolveAsync(string id, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var note = Input.RequiredString(Input.Get(input, "resolutionNote"), "resolutionNote", 1000);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var result = await store.ResolveAsync(id, session.BranchId, session.UserId, note, ct).ConfigureAwait(false);
                    if (result is null)
                    {
                        throw await store.ExistsAsync(id, session.BranchId, ct).ConfigureAwait(false)
                            ? Problem.Conflict("Incident is already resolved.")
                            : Problem.Missing("Incident not found.");
                    }

                    await audit.WriteAsync("reconciliation.incident_resolved", "reconciliation_incident", result.Id, cancellationToken: ct).ConfigureAwait(false);
                    return result;
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
