using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary><c>GET /trainers/{id}/availability</c> (staff): windows ordered by start.</summary>
public sealed class ListTrainerAvailability(ICurrentSession currentSession, ITrainerStore store)
{
    public async Task<AvailabilityList> ExecuteAsync(string id, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        _ = await store.GetAsync(id, session.BranchId, forUpdate: false, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing(TrainerInput.NotFound);
        return new AvailabilityList(await store.ListAvailabilityAsync(id, session.BranchId, cancellationToken).ConfigureAwait(false));
    }
}
