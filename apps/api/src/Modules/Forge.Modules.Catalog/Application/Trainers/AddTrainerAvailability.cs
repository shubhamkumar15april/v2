using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary>
/// <c>POST /trainers/{id}/availability</c> (management): validates startsAt, endsAt and their order before looking the
/// trainer up (locked). Not audited, as in the BFF.
/// </summary>
public sealed class AddTrainerAvailability(ICurrentSession currentSession, IUnitOfWork unitOfWork, ITrainerStore store, IClock clock)
{
    public Task<AvailabilityWindow> ExecuteAsync(string id, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var startsAt = Input.Instant(Input.Get(input, "startsAt"), "startsAt");
        var endsAt = Input.Instant(Input.Get(input, "endsAt"), "endsAt");
        if (string.CompareOrdinal(endsAt, startsAt) <= 0)
        {
            throw Problem.Invalid("Availability must end after it starts.");
        }

        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var trainer = await store.GetAsync(id, session.BranchId, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing(TrainerInput.NotFound);
                var window = new AvailabilityWindow(ForgeId.New("av"), startsAt, endsAt);
                await store.InsertAvailabilityAsync(
                        window.Id, session.BranchId, trainer.Id, JsTimestamp.Parse(startsAt), JsTimestamp.Parse(endsAt), clock.GetCurrentInstant(), ct)
                    .ConfigureAwait(false);
                return window;
            },
            cancellationToken);
    }
}
