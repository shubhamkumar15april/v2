using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Billing.Application.Reconciliation;

public sealed record ReconciliationIncident(
    string Id, string DetectedAt, string Category, string EntityType, string EntityId, string DetailsJson, string Status, string? ResolutionNote);

public sealed record ReconciliationIncidentPage(IReadOnlyList<ReconciliationIncident> Items);

public sealed record ReconciliationRun(int DetectedCount);

public sealed record ReconciliationIncidentResolved(string Id, string Status, string? ResolutionNote);

public interface IReconciliationIncidentStore
{
    Task<IReadOnlyList<ReconciliationIncident>> ListAsync(string branchId, CancellationToken cancellationToken);

    Task<ReconciliationIncidentResolved?> ResolveAsync(string id, string branchId, string userId, string note, CancellationToken cancellationToken);

    /// <summary>Whether the incident exists in the branch, whatever its status.</summary>
    Task<bool> ExistsAsync(string id, string branchId, CancellationToken cancellationToken);
}

/// <summary>
/// <c>/admin/reconciliation-incidents</c> (privacy.ts, owners): the newest 500 incidents, an on-demand
/// <see cref="ReconcileLedgers"/> run, and resolving an incident with a note.
/// </summary>
public sealed class ReconciliationIncidents(
    ICurrentSession currentSession, IReconciliationIncidentStore store, ReconcileLedgers reconcile, IUnitOfWork unitOfWork, IAuditWriter audit)
{
    public async Task<ReconciliationIncidentPage> ListAsync(CancellationToken cancellationToken) =>
        new(await store.ListAsync(currentSession.Require().BranchId, cancellationToken).ConfigureAwait(false));

    public async Task<ReconciliationRun> RunAsync(CancellationToken cancellationToken) =>
        new(await reconcile.ExecuteAsync(currentSession.Require().BranchId, cancellationToken).ConfigureAwait(false));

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
