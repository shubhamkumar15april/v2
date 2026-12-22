using NodaTime;

namespace Forge.Modules.Catalog.Application.Trainers;

public interface ITrainerStore
{
    Task<IReadOnlyList<TrainerRecord>> ListAsync(string branchId, int limit, CancellationToken cancellationToken);

    /// <summary>The trainer in the branch, or null; <paramref name="forUpdate"/> takes a row lock.</summary>
    Task<TrainerRecord?> GetAsync(string id, string branchId, bool forUpdate, CancellationToken cancellationToken);

    Task InsertAsync(TrainerRecord trainer, string branchId, Instant createdAt, CancellationToken cancellationToken);

    Task UpdateAsync(TrainerRecord trainer, string branchId, CancellationToken cancellationToken);

    Task<IReadOnlyList<AvailabilityWindow>> ListAvailabilityAsync(string trainerId, string branchId, CancellationToken cancellationToken);

    Task InsertAvailabilityAsync(
        string id, string branchId, string trainerId, Instant startsAt, Instant endsAt, Instant createdAt, CancellationToken cancellationToken);

    /// <summary>Deletes the window; false when it does not exist for that trainer in the branch.</summary>
    Task<bool> DeleteAvailabilityAsync(string id, string trainerId, string branchId, CancellationToken cancellationToken);
}
