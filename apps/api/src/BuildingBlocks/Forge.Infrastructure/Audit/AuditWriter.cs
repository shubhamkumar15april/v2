using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Persistence.Records;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Infrastructure.Audit;

/// <summary>
/// Port of services/audit.ts. The row is added to the change tracker and persisted by the surrounding
/// <see cref="ForgeUnitOfWork"/> transaction (or immediately when no transaction is active).
/// </summary>
internal sealed class AuditWriter(ForgeDbContext db, ICurrentSession currentSession, IClock clock) : IAuditWriter
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public async Task WriteAsync(
        string action,
        string entityType,
        string entityId,
        IReadOnlyDictionary<string, object?>? metadata = null,
        AuditActor? actor = null,
        CancellationToken cancellationToken = default)
    {
        var session = currentSession.Session;
        var resolved = actor ?? session switch
        {
            null => new AuditActor(null, "anonymous", null),
            _ when session.UserId.StartsWith(ISystemSession.UserPrefix, StringComparison.Ordinal) => AuditActor.System(session.BranchId),
            { ApiKey: not null } => new AuditActor(session.UserId, "api-key", session.BranchId),
            _ => new AuditActor(session.UserId, session.Role, session.BranchId),
        };

        db.AuditEvents.Add(new AuditEventRecord
        {
            Id = ForgeId.New("aud"),
            OccurredAt = clock.GetCurrentInstant(),
            ActorUserId = resolved.UserId,
            ActorRole = resolved.Role,
            Action = action,
            EntityType = entityType,
            EntityId = entityId,
            BranchId = resolved.BranchId
                ?? throw new InvalidOperationException("Audit events require a branch (forge.audit_events.branch_id is NOT NULL)."),
            RequestId = currentSession.TraceId,
            IpAddress = null,
            Metadata = JsonSerializer.Serialize(metadata ?? new Dictionary<string, object?>(), Json),
        });

        if (db.Database.CurrentTransaction is null)
        {
            await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        }
    }
}
