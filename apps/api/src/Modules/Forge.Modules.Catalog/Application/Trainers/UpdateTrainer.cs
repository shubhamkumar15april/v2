using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary><c>PATCH /trainers/{id}</c> (management, If-Match): name, specialty and contact details.</summary>
public sealed class UpdateTrainer(ICurrentSession currentSession, IUnitOfWork unitOfWork, ITrainerStore store, IAuditWriter audit)
{
    public Task<TrainerRecord> ExecuteAsync(string id, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var current = await store.LockAsync(id, session.BranchId, ct).ConfigureAwait(false) ?? throw Problem.Missing("Trainer not found.");
                EntityVersion.Match(ifMatch, current.Version);
                var trainer = TrainerInput.ReadChanges(input, current);
                await store.UpdateAsync(trainer, ct).ConfigureAwait(false);
                await audit.WriteAsync("trainer.updated", "trainer", trainer.Id, cancellationToken: ct).ConfigureAwait(false);
                return trainer;
            },
            cancellationToken);
    }
}
