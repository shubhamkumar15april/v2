using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary>Shared lookups for the class use cases (<c>gymClass()</c> and the trainer scoping of reads).</summary>
public static class ClassAccess
{
    public const string NotFound = "Class not found.";

    public static async Task<ClassRecord> RequireAsync(IClassStore store, string id, string branchId, bool forUpdate, CancellationToken cancellationToken) =>
        await store.GetAsync(id, branchId, forUpdate, cancellationToken).ConfigureAwait(false) ?? throw Problem.Missing(NotFound);

    /// <summary>A trainer sees only their own classes; anyone else in the branch sees every class.</summary>
    public static void EnsureVisible(AuthenticatedSession session, ClassRecord record)
    {
        if (session.Role == Roles.Trainer && (session.TrainerId is null || record.TrainerId != session.TrainerId))
        {
            throw Problem.Missing(NotFound);
        }
    }

    public static ClassItem ToItem(ClassRecord record, string? meetingUrl) =>
        new(record.Id, record.Name, record.TrainerId, JsTimestamp.Format(record.StartsAt), JsTimestamp.Format(record.EndsAt), record.Capacity,
            record.Status, record.Version, record.DeliveryMode, meetingUrl, record.Location);
}
