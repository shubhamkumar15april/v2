using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Security;
using Forge.SharedKernel.Identifiers;
using Microsoft.AspNetCore.Http;
using NodaTime;

namespace Forge.Infrastructure.Audit;

/// <summary>
/// Port of services/audit.ts. The row is part of the surrounding <see cref="IUnitOfWork"/> transaction when there is one.
/// The database lets the application add audit rows but never change or delete them.
/// </summary>
internal sealed class AuditWriter(
    ISqlExecutor sql, ICurrentSession currentSession, IClock clock, ClientAddressResolver addresses, IHttpContextAccessor http, AccountNotices notices) : IAuditWriter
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

        var branchId = resolved.BranchId
            ?? throw new InvalidOperationException("Audit events require a branch (forge.audit_events.branch_id is NOT NULL).");
        await sql.ExecuteAsync(
            """
            INSERT INTO forge.audit_events (id,occurred_at,actor_user_id,actor_role,action,entity_type,entity_id,branch_id,request_id,ip_address,metadata)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
            """,
            [
                ForgeId.New("aud"),
                clock.GetCurrentInstant(),
                resolved.UserId,
                resolved.Role,
                action,
                entityType,
                entityId,
                branchId,
                currentSession.TraceId,
                Address(),
                JsonSerializer.Serialize(metadata ?? new Dictionary<string, object?>(), Json),
            ],
            cancellationToken).ConfigureAwait(false);
        if (entityType == "user")
        {
            await notices.TellAsync(action, entityId, metadata, branchId, currentSession.TraceId, cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>Where a request came from. Scheduled work comes from nowhere.</summary>
    private string? Address()
    {
        if (http.HttpContext is not { } context || currentSession.Session?.UserId.StartsWith(ISystemSession.UserPrefix, StringComparison.Ordinal) == true)
        {
            return null;
        }

        var address = addresses.Resolve(context);
        return address == ClientAddressResolver.Direct ? null : address[..Math.Min(64, address.Length)];
    }
}
