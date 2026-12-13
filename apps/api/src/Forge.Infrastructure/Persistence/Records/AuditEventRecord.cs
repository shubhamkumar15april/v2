using NodaTime;

namespace Forge.Infrastructure.Persistence.Records;

/// <summary>Row of <c>forge.audit_events</c> (append-only: UPDATE/DELETE are revoked from forge_runtime).</summary>
public sealed class AuditEventRecord : IAppendOnly
{
    public required string Id { get; init; }

    public required Instant OccurredAt { get; init; }

    public string? ActorUserId { get; init; }

    public required string ActorRole { get; init; }

    public required string Action { get; init; }

    public required string EntityType { get; init; }

    public required string EntityId { get; init; }

    /// <summary>NOT NULL in the schema: every audit event belongs to a branch.</summary>
    public required string BranchId { get; init; }

    public required string Metadata { get; init; }

    public required string RequestId { get; init; }

    public string? IpAddress { get; init; }
}
