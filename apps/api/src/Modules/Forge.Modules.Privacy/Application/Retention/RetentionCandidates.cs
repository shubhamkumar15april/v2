using Forge.Modules.Privacy.Domain;
using NodaTime;

namespace Forge.Modules.Privacy.Application.Retention;

public sealed record RetentionCandidate(string MemberId, string MemberCode, string DisplayName, LocalDate? LastEnd, int AssessmentCount, bool LegalHold);

public interface IRetentionStore
{
    Task<IReadOnlyList<RetentionCandidate>> ListAsync(string branchId, LocalDate lastEndCutoff, CancellationToken cancellationToken);
}

/// <summary><c>forge.retention_candidates(branch, today)</c>, with the cutoff computed by <see cref="RetentionPolicy"/>.</summary>
public sealed class RetentionCandidates(IRetentionStore store)
{
    public Task<IReadOnlyList<RetentionCandidate>> ListAsync(string branchId, LocalDate today, CancellationToken cancellationToken) =>
        store.ListAsync(branchId, RetentionPolicy.LastEndCutoff(today), cancellationToken);
}
