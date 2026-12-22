using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary><c>DELETE /trainers/{id}/availability/{availabilityId}</c> (management): 204, or 404 when the window is not the trainer's.</summary>
public sealed class RemoveTrainerAvailability(ICurrentSession currentSession, ITrainerStore store)
{
    public async Task ExecuteAsync(string id, string availabilityId, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        if (!await store.DeleteAvailabilityAsync(availabilityId, id, session.BranchId, cancellationToken).ConfigureAwait(false))
        {
            throw Problem.Missing("Availability window not found.");
        }
    }
}
