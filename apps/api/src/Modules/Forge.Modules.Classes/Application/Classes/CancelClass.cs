using Forge.Application.Abstractions;

namespace Forge.Modules.Classes.Application.Classes;

/// <summary><c>POST /classes/{id}/cancel</c> (desk): cancels the class and every open booking; repeating it is harmless.</summary>
public sealed class CancelClass(ICurrentSession currentSession, IUnitOfWork unitOfWork, IClassStore store, IAuditWriter audit)
{
    public async Task<ClassCancelled> ExecuteAsync(string id, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var record = await ClassAccess.RequireAsync(store, id, session.BranchId, forUpdate: true, ct).ConfigureAwait(false);
                    var affected = await store.CancelAsync(record.Id, session.BranchId, ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "class.cancelled", "class", record.Id, new Dictionary<string, object?> { ["affectedCount"] = affected.Count }, cancellationToken: ct)
                        .ConfigureAwait(false);
                    return new ClassCancelled(record.Id, "cancelled", [.. affected.Distinct(StringComparer.Ordinal)]);
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
