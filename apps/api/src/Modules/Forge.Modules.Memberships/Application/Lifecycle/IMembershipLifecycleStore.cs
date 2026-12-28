using Forge.Modules.Memberships.Domain;
using NodaTime;

namespace Forge.Modules.Memberships.Application.Lifecycle;

public sealed record BranchClock(string Id, string TimeZone);

public sealed record MemberLifecycleState(IReadOnlyList<MembershipState> Memberships, IReadOnlyList<FreezeState> Freezes, int GraceDays);

/// <summary>Persistence for the membership lifecycle (SQL from the former PL/pgSQL functions, verbatim where possible).</summary>
public interface IMembershipLifecycleStore
{
    Task LockMemberAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task<MemberLifecycleState> LoadAsync(string branchId, string memberId, CancellationToken cancellationToken);

    /// <summary>Cancels an open membership; returns its new end date, or null when it was not open.</summary>
    Task<LocalDate?> CancelAsync(string branchId, string membershipId, LocalDate effective, Instant bookingCutoff, Instant now, CancellationToken cancellationToken);

    Task ActivateAsync(string membershipId, CancellationToken cancellationToken);

    Task FreezeAsync(string membershipId, string freezeId, int remainingDays, CancellationToken cancellationToken);

    Task ResumeAsync(string membershipId, string freezeId, LocalDate resumedOn, LocalDate newEndDate, CancellationToken cancellationToken);

    Task ExpireAsync(string membershipId, CancellationToken cancellationToken);

    /// <summary><c>append_membership_event</c>: idempotent on <c>membership:type:day</c>.</summary>
    Task AppendEventAsync(string branchId, string membershipId, string type, LocalDate day, string? actorUserId, Instant now, CancellationToken cancellationToken);

    /// <summary><c>append_membership_event</c> with a JSON object payload (resume records the old and new end dates).</summary>
    Task AppendEventAsync(string branchId, string membershipId, string type, LocalDate day, string? actorUserId, string payloadJson, Instant now, CancellationToken cancellationToken);

    Task<IReadOnlyList<BranchClock>> ListBranchesAsync(CancellationToken cancellationToken);

    /// <summary><c>pg_try_advisory_xact_lock(hashtextextended('lifecycle:'||branch,0))</c>, the lock the SQL job used.</summary>
    Task<bool> TryLockBranchAsync(string branchId, CancellationToken cancellationToken);

    Task<LocalDate?> CheckpointAsync(string branchId, CancellationToken cancellationToken);

    Task<IReadOnlyList<string>> MembersDueAsync(string branchId, LocalDate today, CancellationToken cancellationToken);

    Task SaveCheckpointAsync(string branchId, LocalDate through, string runId, Instant now, CancellationToken cancellationToken);

    Task RecordRunAsync(LifecycleRun run, CancellationToken cancellationToken);
}

/// <summary>
/// One <c>job_runs</c> row. The status is <c>completed</c>, <c>partial</c> (some members failed, the others are saved) or
/// <c>failed</c>; the errors are SQLSTATE codes, with the member id where one member failed, never free text.
/// </summary>
public sealed record LifecycleRun(
    string Id, string BranchId, Instant StartedAt, Instant CompletedAt, LocalDate From, LocalDate Through, string Status, int Processed, int Failed,
    string? Errors);
