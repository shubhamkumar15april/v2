using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Identity.Application;

/// <summary><c>GET /approvals</c>.</summary>
public sealed record ApprovalPage(IReadOnlyList<Approval> Items, string? NextCursor);

/// <summary>
/// <c>POST /approvals/{id}/decision</c>. <paramref name="Invitation"/> is the invitation that was approved, with its link's
/// token given this once.
/// </summary>
public sealed record ApprovalDecided(Approval Approval, InvitationCreated? Invitation);

/// <summary>
/// Everything that waits for a second person, in one list, and the decision about it (features/approvals.ts). Approving
/// does what was asked for, after checking it again. A refund is decided with its payment.
/// </summary>
public sealed class ApprovalDesk(
    IApprovals approvals,
    IEnumerable<IApprovedAction> actions,
    IOwnerStepUp stepUp,
    IKeysetCursorCodec cursors,
    IUnitOfWork unitOfWork,
    IAuditWriter audit)
{
    /// <summary><c>GET /approvals</c>.</summary>
    public async Task<ApprovalPage> ListAsync(QueryValues query, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("status", "limit", "cursor");
        var status = Input.Choice(JsonSerializer.SerializeToElement(query.Get("status") ?? "waiting"), "status", ["waiting", "decided"]);
        if (!await approvals.ReadyAsync(ct).ConfigureAwait(false))
        {
            return new ApprovalPage([], null);
        }

        var pageSize = Input.Limit(query.Get("limit"));
        var filter = cursors.FilterKey("approvals", status);
        var after = cursors.Decode<ApprovalCursor>(query.Get("cursor"), filter);
        var rows = await approvals.ListAsync(status == "waiting", after, pageSize + 1, ct).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filter, row => new ApprovalCursor(row.CreatedAt, row.Id));
        return new ApprovalPage(page.Items, page.NextCursor);
    }

    /// <summary>The person who asked can only take it back. Whoever approves gives their own password, because they do it now.</summary>
    public async Task<ApprovalDecided> DecideAsync(string id, JsonElement body, CancellationToken ct)
    {
        Input.RequireObject(body);
        var approve = Input.Choice(Input.Get(body, "decision"), "decision", ["approve", "decline"]) == "approve";
        var waiting = await approvals.ReadyAsync(ct).ConfigureAwait(false) ? await approvals.ReadAsync(id, ct).ConfigureAwait(false) : null;
        if (waiting is null || waiting.Kind == ApprovalKinds.Refund)
        {
            throw Problem.Missing("Request not found.");
        }

        if (approve && waiting.RequestedByMe)
        {
            throw Problem.Forbidden("Somebody else has to approve what you asked for.");
        }

        if (!waiting.RequestedByMe && !approvals.KindsToApprove().Contains(waiting.Kind))
        {
            throw Problem.Forbidden();
        }

        if (waiting.Status != "waiting")
        {
            throw Decided();
        }

        if (approve && !waiting.CanApprove)
        {
            throw Problem.Forbidden("You cannot approve a role for yourself.");
        }

        if (approve)
        {
            await stepUp.VerifyActorAsync(body, "approval.approve", ct).ConfigureAwait(false);
        }

        var then = await unitOfWork.InTransactionAsync(tx => SaveAsync(waiting, approve, tx), ct).ConfigureAwait(false);
        var done = then is null ? null : await then(ct).ConfigureAwait(false);
        return new ApprovalDecided((await approvals.ReadAsync(id, ct).ConfigureAwait(false))!, done as InvitationCreated);
    }

    private async Task<Func<CancellationToken, Task<object?>>?> SaveAsync(Approval waiting, bool approve, CancellationToken ct)
    {
        var asked = await approvals.TakeAsync(waiting.Id, ct).ConfigureAwait(false) ?? throw Decided();

        Func<CancellationToken, Task<object?>>? then = null;
        if (approve)
        {
            then = await actions.Single(action => action.Kind == waiting.Kind).CarryOutAsync(asked.Payload, asked.RequestedBy, ct).ConfigureAwait(false);
        }

        await approvals.CloseAsync(waiting.Id, approve, ct).ConfigureAwait(false);
        var about = new Dictionary<string, object?> { ["kind"] = waiting.Kind, ["requestedBy"] = asked.RequestedBy };
        if (waiting.AmountMinor is not null)
        {
            about["amountMinor"] = waiting.AmountMinor;
        }

        await audit.WriteAsync(approve ? "approval.approved" : "approval.declined", "approval_request", waiting.Id, about, cancellationToken: ct).ConfigureAwait(false);
        return then;
    }

    private static ForgeProblemException Decided() => Problem.Conflict("This has been decided already.", "approval-decided");
}

/// <summary>An approved Owner or Organization Head: a role for somebody here, or an invitation to it.</summary>
public sealed class ApprovedOwner(RoleAssignmentDesk roles, Invitations invitations) : IApprovedAction
{
    public string Kind => ApprovalKinds.Owner;

    public Task<Func<CancellationToken, Task<object?>>?> CarryOutAsync(JsonElement payload, string askedBy, CancellationToken cancellationToken) =>
        payload.TryGetProperty("email", out _)
            ? invitations.ApprovedAsync(payload, askedBy, cancellationToken)
            : roles.ApprovedAsync(payload, askedBy, cancellationToken);
}
