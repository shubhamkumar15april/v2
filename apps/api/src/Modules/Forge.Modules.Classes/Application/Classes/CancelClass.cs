using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary><c>PATCH /classes/{id}</c> with <c>status: cancelled</c> (desk): cancels the class and every open booking; repeating it is harmless.</summary>
public sealed class CancelClass(IClassStore store, IAuditWriter audit)
{
    /// <summary>Runs inside the caller's transaction, on the row it locked.</summary>
    public async Task<ClassItem> ExecuteAsync(ClassRecord record, string branchId, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(record);
        var affected = await store.CancelAsync(record.Id, branchId, cancellationToken).ConfigureAwait(false);
        await audit.WriteAsync(
                "class.cancelled", "class", record.Id, new Dictionary<string, object?> { ["affectedCount"] = affected.Count },
                cancellationToken: cancellationToken)
            .ConfigureAwait(false);
        return new ClassItem(
            record.Id, record.Name, record.TrainerId, JsTimestamp.Format(record.StartsAt), JsTimestamp.Format(record.EndsAt), record.Capacity, "cancelled",
            record.Status == "cancelled" ? record.Version : record.Version + 1, record.DeliveryMode, record.MeetingUrl, record.Location);
    }
}
