using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Members.Application.Suspensions;

public sealed record MemberSuspensionItem(
    string Id, string Reason, string SuspendedAt, string SuspendedBy, string? LiftedAt, string? LiftedBy, string? LiftNote);

/// <summary><c>PUT /members/{id}/suspension</c>: the suspension that was opened or lifted, and when.</summary>
public sealed record MemberSuspensionChanged(string Id, string MemberId, bool Suspended, string ChangedAt);

public sealed record NewSuspension(string Id, string BranchId, string MemberId, string Reason, Instant SuspendedAt, string SuspendedBy);

/// <summary>Suspension rows (frontdesk.ts and services/suspensions.ts SQL).</summary>
public interface IMemberSuspensionStore
{
    /// <summary>The newest 50 suspensions of the member.</summary>
    Task<IReadOnlyList<MemberSuspensionItem>> ListAsync(string branchId, string memberId, CancellationToken cancellationToken);

    /// <summary>The id of the member's open suspension, or null.</summary>
    Task<string?> OpenAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task InsertAsync(NewSuspension suspension, CancellationToken cancellationToken);

    Task LiftAsync(string suspensionId, Instant liftedAt, string liftedBy, string? note, CancellationToken cancellationToken);
}

/// <summary>
/// Member suspension and reactivation (WF-13/14, frontdesk.ts). At most one suspension is open per member and the
/// history is kept. Devices are updated after the write commits, best effort.
/// </summary>
public sealed class MemberSuspensions(
    ICurrentSession currentSession,
    IMemberRecords members,
    IMemberSuspensionStore store,
    IMemberBiometricSync biometrics,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    /// <summary>One switch for both directions, so the two states cannot be set by two different operations.</summary>
    public Task<MemberSuspensionChanged> SetAsync(string memberId, JsonElement input, CancellationToken cancellationToken) =>
        Input.Get(input, "suspended") switch
        {
            { ValueKind: JsonValueKind.True } => SuspendAsync(memberId, input, cancellationToken),
            { ValueKind: JsonValueKind.False } => ReactivateAsync(memberId, input, cancellationToken),
            _ => throw Problem.Invalid("suspended must be true or false."),
        };

    private async Task<MemberSuspensionChanged> SuspendAsync(string memberId, JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var reason = Input.RequiredString(Input.Get(input, "reason"), "reason", 300);
        var result = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var member = await members.FindAsync(memberId, forUpdate: true, active: false, ct).ConfigureAwait(false);
                if (member.Status == "anonymized")
                {
                    throw Problem.Conflict("Anonymized members cannot be suspended.");
                }

                if (await store.OpenAsync(actor.BranchId, member.Id, ct).ConfigureAwait(false) is not null)
                {
                    throw Problem.Conflict("Member is already suspended.", "already-suspended");
                }

                var suspension = new NewSuspension(ForgeId.New("msp"), actor.BranchId, member.Id, reason, clock.GetCurrentInstant(), actor.UserId);
                await store.InsertAsync(suspension, ct).ConfigureAwait(false);
                await AuditAsync("member.suspended", member.Id, suspension.Id, ct).ConfigureAwait(false);
                return new MemberSuspensionChanged(suspension.Id, member.Id, Suspended: true, JsTimestamp.Format(suspension.SuspendedAt));
            },
            cancellationToken).ConfigureAwait(false);
        await biometrics.SyncBestEffortAsync(result.MemberId, cancellationToken).ConfigureAwait(false);
        return result;
    }

    private async Task<MemberSuspensionChanged> ReactivateAsync(string memberId, JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var note = Input.Optional(Input.Get(input, "note"), "note", 300);
        var result = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var member = await members.FindAsync(memberId, forUpdate: true, active: false, ct).ConfigureAwait(false);
                var open = await store.OpenAsync(actor.BranchId, member.Id, ct).ConfigureAwait(false)
                    ?? throw Problem.Conflict("Member is not suspended.", "not-suspended");
                var liftedAt = clock.GetCurrentInstant();
                await store.LiftAsync(open, liftedAt, actor.UserId, note, ct).ConfigureAwait(false);
                await AuditAsync("member.reactivated", member.Id, open, ct).ConfigureAwait(false);
                return new MemberSuspensionChanged(open, member.Id, Suspended: false, JsTimestamp.Format(liftedAt));
            },
            cancellationToken).ConfigureAwait(false);
        await biometrics.SyncBestEffortAsync(result.MemberId, cancellationToken).ConfigureAwait(false);
        return result;
    }

    private Task AuditAsync(string action, string memberId, string suspensionId, CancellationToken cancellationToken) =>
        audit.WriteAsync(action, "member", memberId, new Dictionary<string, object?> { ["suspensionId"] = suspensionId }, cancellationToken: cancellationToken);
}
