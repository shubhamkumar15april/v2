using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>
/// <c>POST /refund-requests/{id}/decision</c> (decideRefund() in refunds.ts): somebody else who may refund approves a waiting
/// refund, or turns it down. The person who asked can only take it back. Approving is when the money leaves, so everything
/// about the payment is checked again and the approver gives their own password.
/// </summary>
public sealed class RefundDecisions(
    ICurrentSession currentSession,
    IIdempotencyService idempotency,
    IOwnerStepUp stepUp,
    IAuditWriter audit,
    IPaymentKeys paymentKeys,
    ILedgerStore ledger,
    IRefundRequestStore store,
    RefundApprovals approvals,
    ProviderRefunds providerRefunds,
    IClock clock)
{
    private static readonly string[] Decisions = ["approve", "decline"];

    public async Task<PaymentRefundRequestItem> DecideAsync(
        string requestId, JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        Input.RequireObject(input);
        var approve = Input.Choice(Input.Get(input, "decision"), "decision", Decisions) == "approve";
        var waiting = await approvals.ReadyAsync(cancellationToken).ConfigureAwait(false)
            ? await store.FindAsync(actor.BranchId, requestId, cancellationToken).ConfigureAwait(false)
            : null;
        if (waiting is null)
        {
            throw Problem.Missing("Refund request not found.");
        }

        if (approve)
        {
            if (waiting.CreatedBy == actor.UserId)
            {
                throw Problem.Forbidden("Somebody else has to approve a refund that you asked for.");
            }

            await stepUp.VerifyAsync(input, "payment.refund_approve", cancellationToken).ConfigureAwait(false);
        }

        PaymentGatewayKeys? keys = null;
        await idempotency.ExecuteAsync(
                idempotencyKey,
                "POST",
                path,
                OwnerStepUpFields.Without(input),
                async ct =>
                {
                    keys = await RecordAsync(actor.BranchId, actor.UserId, waiting, approve, ct).ConfigureAwait(false);
                    return new IdempotentResponse(200, new Dictionary<string, string> { ["id"] = requestId });
                },
                cancellationToken)
            .ConfigureAwait(false);
        if (keys is not null)
        {
            await providerRefunds.SendAsync(actor.BranchId, keys, requestId, isNew: true, cancellationToken).ConfigureAwait(false);
        }

        return await approvals.ItemAsync(requestId, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Records the decision. Answers with Razorpay's keys when Razorpay still has to send the money.</summary>
    private async Task<PaymentGatewayKeys?> RecordAsync(string branchId, string userId, RefundRequestRow waiting, bool approve, CancellationToken ct)
    {
        var payment = await RefundLedger.LockPaymentAsync(ledger, branchId, waiting.PaymentId, ct).ConfigureAwait(false);
        if (await store.LockAsync(branchId, waiting.Id, ct).ConfigureAwait(false) is not ("awaiting_approval", var throughProvider))
        {
            throw Problem.Conflict("This refund has been decided already.", "refund-decided");
        }

        var about = new Dictionary<string, object?>
        {
            ["paymentId"] = payment.Id,
            ["amountMinor"] = waiting.AmountMinor,
            ["requestedBy"] = waiting.CreatedBy,
        };
        if (!approve)
        {
            await store.DecideAsync(branchId, waiting.Id, "declined", null, userId, ct).ConfigureAwait(false);
            await audit.WriteAsync("payment.refund_declined", "payment_refund_request", waiting.Id, about, cancellationToken: ct).ConfigureAwait(false);
            return null;
        }

        var refund = new RefundInput(waiting.AmountMinor, waiting.Reason, waiting.Deallocations);
        await RefundLedger.CheckAsync(ledger, branchId, payment, refund, ct).ConfigureAwait(false);
        PaymentGatewayKeys? keys = null;
        if (throughProvider)
        {
            keys = await paymentKeys.ForBranchAsync(branchId, ct).ConfigureAwait(false)
                ?? throw Problem.Conflict("Connect Razorpay to send a refund through it.", "online-payments-not-connected");
            await store.DecideAsync(branchId, waiting.Id, "pending", null, userId, ct).ConfigureAwait(false);
        }
        else
        {
            if (payment.Method == "cash")
            {
                await ledger.JoinCashDeskAsync(branchId, ct).ConfigureAwait(false);
            }

            var (recorded, _) = await RefundLedger.WriteAsync(ledger, branchId, userId, waiting.CreatedBy, payment, refund, clock.GetCurrentInstant(), ct)
                .ConfigureAwait(false);
            await store.DecideAsync(branchId, waiting.Id, "processed", recorded.Id, userId, ct).ConfigureAwait(false);
            await audit.WriteAsync(
                    "payment.refunded", "refund", recorded.Id, new Dictionary<string, object?>(about) { ["requestId"] = waiting.Id }, cancellationToken: ct)
                .ConfigureAwait(false);
        }

        await audit.WriteAsync("payment.refund_approved", "payment_refund_request", waiting.Id, about, cancellationToken: ct).ConfigureAwait(false);
        return keys;
    }
}
