using Forge.Application.Abstractions;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary><c>GET /trainers/{id}</c> (staff): the trainer and its availability windows.</summary>
public sealed class GetTrainer(ICurrentSession currentSession, ITrainerStore store)
{
    public async Task<TrainerDetail> ExecuteAsync(string id, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var t = await store.GetAsync(id, session.BranchId, forUpdate: false, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing(TrainerInput.NotFound);
        var availability = await store.ListAvailabilityAsync(t.Id, session.BranchId, cancellationToken).ConfigureAwait(false);
        return new TrainerDetail(t.Id, t.Name, t.Specialty, t.Phone, t.Email, t.Status, t.Version, availability);
    }
}
