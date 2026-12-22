using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary><c>PATCH /trainers/{id}</c> (management, If-Match): edits fields and status (active or inactive).</summary>
public sealed class UpdateTrainer(ICurrentSession currentSession, IUnitOfWork unitOfWork, ITrainerStore store, IAuditWriter audit)
{
    public Task<TrainerRecord> ExecuteAsync(string id, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var existing = await store.GetAsync(id, session.BranchId, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing(TrainerInput.NotFound);
                EntityVersion.Match(ifMatch, existing.Version);
                var trainer = TrainerInput.Apply(input, existing, existing.Id);
                await store.UpdateAsync(trainer, session.BranchId, ct).ConfigureAwait(false);
                await audit.WriteAsync("trainer.updated", "trainer", trainer.Id, cancellationToken: ct).ConfigureAwait(false);
                return trainer;
            },
            cancellationToken);
    }
}
