using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary><c>POST /trainers</c> (management): new trainers start active at version 1.</summary>
public sealed class CreateTrainer(ICurrentSession currentSession, IUnitOfWork unitOfWork, ITrainerStore store, IAuditWriter audit, IClock clock)
{
    public Task<TrainerRecord> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var trainer = TrainerInput.Apply(input, null, ForgeId.New("tr"));
                await store.InsertAsync(trainer, session.BranchId, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                await audit.WriteAsync("trainer.created", "trainer", trainer.Id, cancellationToken: ct).ConfigureAwait(false);
                return trainer;
            },
            cancellationToken);
    }
}
