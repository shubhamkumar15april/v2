using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Operations.Domain;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Operations.Application.Announcements;

/// <summary>
/// <c>POST /announcements</c> (writeAnnouncement in operations.ts). Validation order and messages match the BFF:
/// title, audience, publishAt, expiresAt, "expiresAt must be after publishAt.", then body.
/// </summary>
public sealed class CreateAnnouncement(
    ICurrentSession currentSession, IUnitOfWork unitOfWork, IAnnouncementStore store, IAuditWriter audit, IClock clock)
{
    public Task<AnnouncementCreated> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var id = ForgeId.New("ann");
                var title = Input.RequiredString(Input.Get(input, "title"), "title");
                var audience = Input.Choice(Input.Get(input, "audience"), "audience", AnnouncementAudience.All);
                var publishAt = Input.Instant(Input.Get(input, "publishAt"), "publishAt");
                var expiresRaw = Input.Get(input, "expiresAt");
                var expiresAt = Input.IsTruthy(expiresRaw) ? Input.Instant(expiresRaw, "expiresAt") : null;
                if (expiresAt is not null && string.CompareOrdinal(expiresAt, publishAt) <= 0)
                {
                    throw Problem.Invalid("expiresAt must be after publishAt.");
                }

                var body = Input.RequiredString(Input.Get(input, "body"), "body", 4000);
                await store.InsertAsync(
                    new NewAnnouncement(
                        id,
                        session.BranchId,
                        title,
                        body,
                        audience,
                        JsTimestamp.Parse(publishAt),
                        expiresAt is null ? null : JsTimestamp.Parse(expiresAt),
                        session.UserId,
                        clock.GetCurrentInstant()),
                    ct).ConfigureAwait(false);
                await audit.WriteAsync("announcement.created", "announcement", id, cancellationToken: ct).ConfigureAwait(false);
                return new AnnouncementCreated(id, title, audience, publishAt, 1);
            },
            cancellationToken);
    }
}
