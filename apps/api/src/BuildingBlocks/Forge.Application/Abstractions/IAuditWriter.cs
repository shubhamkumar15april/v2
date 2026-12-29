using Forge.SharedKernel.Identity;

namespace Forge.Application.Abstractions;

/// <summary>Writes <c>forge.audit_events</c> rows in the ambient transaction (port of services/audit.ts).</summary>
public interface IAuditWriter
{
    /// <summary>
    /// Records an audit event. When <paramref name="actor"/> is null the current session is used;
    /// pass <see cref="AuditActor.System"/> for background jobs.
    /// </summary>
    Task WriteAsync(
        string action,
        string entityType,
        string entityId,
        IReadOnlyDictionary<string, object?>? metadata = null,
        AuditActor? actor = null,
        CancellationToken cancellationToken = default);
}

/// <summary>The actor recorded on an audit event.</summary>
public sealed record AuditActor(string? UserId, string Role, string? BranchId)
{
    /// <summary>Anonymous/system actor (<c>actor_role = 'anonymous'</c>, matching a null session in audit.ts).</summary>
    public static AuditActor System(string? branchId) => new(null, "anonymous", branchId);

    /// <summary>
    /// The signed-in person, in the log of the branch a change is for. A change for the whole organization (null) stays in
    /// the log of the branch they work in.
    /// </summary>
    public static AuditActor At(AuthenticatedSession session, string? branchId)
    {
        ArgumentNullException.ThrowIfNull(session);
        return new(session.UserId, session.Role, branchId ?? session.BranchId);
    }
}
