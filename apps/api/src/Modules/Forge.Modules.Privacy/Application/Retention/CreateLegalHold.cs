using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Privacy.Application;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Privacy.Application.Retention;

/// <summary><c>POST /retention/legal-holds</c> (owners): an active legal hold keeps a member's assessments out of retention wipes.</summary>
public sealed class CreateLegalHold(ICurrentSession currentSession, IUnitOfWork unitOfWork, IPrivacyStore store, IAuditWriter audit, IClock clock)
{
    public async Task<LegalHoldCreated> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var memberId = Input.RequiredString(Input.Get(input, "memberId"), "memberId", 64);
        var reason = Input.RequiredString(Input.Get(input, "reason"), "reason", 500);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    if (!await store.LockMemberAsync(session.BranchId, memberId, ct).ConfigureAwait(false))
                    {
                        throw Problem.Missing(PrivacyMessages.MemberNotFound);
                    }

                    var hold = new LegalHoldCreated(ForgeId.New("lh"), memberId, true);
                    await store.InsertLegalHoldAsync(hold.Id, session.BranchId, memberId, reason, session.UserId, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                    await audit.WriteAsync("retention.legal_hold_created", "member", memberId, cancellationToken: ct).ConfigureAwait(false);
                    return hold;
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
