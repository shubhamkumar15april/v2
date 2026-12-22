using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Operations.Application.Announcements;

/// <summary>
/// <c>PATCH /announcements/{id}</c> (writeAnnouncement in operations.ts): branch-scoped lookup under a row lock,
/// <c>If-Match</c> check, then title/body/expiresAt updates (a new expiry must follow publishAt, as on create). Omitted or null fields keep their value; a falsy
/// <c>expiresAt</c> clears the expiry.
/// </summary>
public sealed class UpdateAnnouncement(ICurrentSession currentSession, IUnitOfWork unitOfWork, IAnnouncementStore store, IAuditWriter audit)
{
    public Task<AnnouncementUpdated> ExecuteAsync(string id, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var existing = await store.LockAsync(id, session.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Announcement not found.");
                EntityVersion.Match(ifMatch, existing.Version);

                var titleRaw = Input.Get(input, "title");
                var title = Input.IsNullish(titleRaw) ? existing.Title : Input.RequiredString(titleRaw, "title");
                var bodyRaw = Input.Get(input, "body");
                var body = Input.IsNullish(bodyRaw) ? existing.Body : Input.RequiredString(bodyRaw, "body", 4000);
                var expiresRaw = Input.Get(input, "expiresAt");
                var expiresAt = Input.IsNullish(expiresRaw)
                    ? existing.ExpiresAt
                    : Input.IsTruthy(expiresRaw) ? JsTimestamp.Parse(Input.Instant(expiresRaw, "expiresAt")) : null;
                if (Input.IsTruthy(expiresRaw) && expiresAt is { } expires && expires <= existing.PublishAt)
                {
                    throw Problem.Invalid("expiresAt must be after publishAt.");
                }

                await store.UpdateAsync(existing.Id, title, body, expiresAt, ct).ConfigureAwait(false);
                await audit.WriteAsync("announcement.updated", "announcement", existing.Id, cancellationToken: ct).ConfigureAwait(false);
                return new AnnouncementUpdated(existing.Id, title, existing.Version + 1);
            },
            cancellationToken);
    }
}
