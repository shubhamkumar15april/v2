using NodaTime;

namespace Forge.Modules.Catalog.Application.Trainers;

public interface ITrainerStore
{
    Task<IReadOnlyList<TrainerRecord>> ListAsync(string branchId, TrainerCursor? after, int take, CancellationToken cancellationToken);

    /// <summary>The trainer in the branch, or null.</summary>
    Task<TrainerRecord?> GetAsync(string id, string branchId, CancellationToken cancellationToken);

    /// <summary>The trainer in the branch, locked for the write that follows, or null.</summary>
    Task<TrainerRecord?> LockAsync(string id, string branchId, CancellationToken cancellationToken);

    Task UpdateAsync(TrainerRecord trainer, CancellationToken cancellationToken);

    Task InsertAsync(TrainerRecord trainer, string branchId, Instant createdAt, CancellationToken cancellationToken);

    Task<IReadOnlyList<AvailabilityWindow>> ListAvailabilityAsync(string trainerId, string branchId, CancellationToken cancellationToken);
}
