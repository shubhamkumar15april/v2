using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>What an owner asked to give back.</summary>
public sealed record RefundInput(long AmountMinor, string Reason, IReadOnlyList<AllocationRequest> Deallocations);

/// <summary>
/// Refunds sent through Razorpay (refunds.ts). The ledger is written only when Razorpay says the money went back, which may
/// be in its answer, in a webhook (Integrations) or seen by <see cref="PendingRefundsTask"/>.
/// </summary>
public sealed class ProviderRefunds(
    IUnitOfWork unitOfWork,
    IIdempotencyService idempotency,
    IAuditWriter audit,
    IPaymentGateway gateway,
    IPaymentKeys paymentKeys,
    ILedgerStore ledger,
    IRefundRequestStore store,
    RefundApprovals approvals,
    PermissionMode mode,
    IClock clock) : IProviderRefundSettlement
{
    public const string Provider = "razorpay";

    /// <summary>Waiting refunds looked at per branch and run of the five-minute job.</summary>
    private const int ChecksPerRun = 20;

    private const int MaxError = 300;

    /// <summary>For <c>GET /payments/{id}</c>: the refunds asked of Razorpay, and whether another can be sent that way.</summary>
    public async Task<(IReadOnlyList<PaymentRefundRequestItem> Requests, bool CanRefundOnline)> OfPaymentAsync(
        AuthenticatedSession reader, PaymentListItem payment, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(reader);
        ArgumentNullException.ThrowIfNull(payment);
        var online = payment.Method == Provider;
        // Without an organization's limit only a payment through Razorpay has requests.
        if (!online && !mode.ManagesAssignments)
        {
            return ([], false);
        }

        var requests = await store.ListAsync(payment.Id, reader.UserId, cancellationToken).ConfigureAwait(false);
        if (!online)
        {
            return (requests, false);
        }

        var connected = await paymentKeys.AreSetAsync(reader.BranchId, cancellationToken).ConfigureAwait(false);
        return (requests, connected && !string.IsNullOrEmpty(payment.ExternalReference));
    }

    /// <summary>While one is on its way, another refund could spend the same money or make its invoice split wrong.</summary>
    public async Task RefuseWhilePendingAsync(string paymentId, CancellationToken cancellationToken)
    {
        var open = await store.OpenStatusAsync(paymentId, cancellationToken).ConfigureAwait(false);
        if (open is not null)
        {
            throw Problem.Conflict(
                open == "pending"
                    ? "A refund of this payment is already on its way through Razorpay."
                    : "A refund of this payment is already waiting for approval.",
                "refund-in-progress");
        }
    }

    /// <summary>
    /// Stores what is asked for, then asks Razorpay, then records the outcome: the call is never made inside a transaction,
    /// and a retry with the same Idempotency-Key carries on with the same request. Always 202 with the request's state now.
    /// </summary>
    public async Task<IdempotentResponse> RequestAsync(
        AuditActor actor, string paymentId, RefundInput refund, string? idempotencyKey, string path, JsonElement payload, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(actor);
        ArgumentNullException.ThrowIfNull(refund);
        var branchId = actor.BranchId!;
        var keys = await paymentKeys.ForBranchAsync(branchId, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Conflict("Connect Razorpay to send a refund through it.", "online-payments-not-connected");

        var isNew = false;
        var stored = await idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            payload,
            async ct =>
            {
                var payment = await RefundLedger.LockPaymentAsync(ledger, branchId, paymentId, ct).ConfigureAwait(false);
                if (payment.Method != Provider || string.IsNullOrEmpty(payment.ExternalReference))
                {
                    throw Problem.Invalid("Only a payment made through Razorpay can be refunded through Razorpay.");
                }

                await RefuseWhilePendingAsync(payment.Id, ct).ConfigureAwait(false);
                await RefundLedger.CheckAsync(ledger, branchId, payment, refund, ct).ConfigureAwait(false);
                var status = await approvals.AreNeededAsync(refund.AmountMinor, payment.Currency, ct).ConfigureAwait(false) ? "awaiting_approval" : "pending";
                var id = await approvals.StoreAsync(payment, refund, status, Provider, ct).ConfigureAwait(false);
                isNew = true;
                return new IdempotentResponse(202, new Dictionary<string, string> { ["id"] = id });
            },
            cancellationToken).ConfigureAwait(false);

        var requestId = stored.Body is JsonElement replayed ? replayed.GetProperty("id").GetString()! : ((Dictionary<string, string>)stored.Body!)["id"];
        await SendAsync(branchId, keys, requestId, isNew, cancellationToken).ConfigureAwait(false);
        return new IdempotentResponse(202, await store.ItemAsync(branchId, requestId, cancellationToken).ConfigureAwait(false));
    }

    /// <summary>Sends a waiting refund to Razorpay and records the answer, if there is one.</summary>
    public async Task SendAsync(string branchId, PaymentGatewayKeys keys, string requestId, bool isNew, CancellationToken cancellationToken)
    {
        if (await store.FindAsync(branchId, requestId, cancellationToken).ConfigureAwait(false) is not { Status: "pending" } row)
        {
            return;
        }

        try
        {
            await AdvanceAsync(branchId, keys, row, isNew, cancellationToken).ConfigureAwait(false);
        }
        catch (ForgeProblemException ex) when (IsProviderProblem(ex))
        {
            // No usable answer. It may have been sent, so it stays pending: the webhook or the next run finds out.
        }
    }

    /// <summary>Asks Razorpay about the branch's waiting refunds. Returns how many are settled now.</summary>
    public async Task<int> CheckPendingAsync(string branchId, CancellationToken cancellationToken)
    {
        if (await paymentKeys.ForBranchAsync(branchId, cancellationToken).ConfigureAwait(false) is not { } keys)
        {
            return 0;
        }

        var settled = 0;
        Exception? failure = null;
        foreach (var requestId in await store.ClaimDueAsync(branchId, ChecksPerRun, cancellationToken).ConfigureAwait(false))
        {
            try
            {
                var row = await store.FindAsync(branchId, requestId, cancellationToken).ConfigureAwait(false);
                if (row is not null && await AdvanceAsync(branchId, keys, row, isNew: false, cancellationToken).ConfigureAwait(false))
                {
                    settled++;
                }
            }
#pragma warning disable CA1031 // One refund that cannot be read does not hold up the others; the failure is thrown below.
            catch (Exception ex) when (ex is not OperationCanceledException)
#pragma warning restore CA1031
            {
                failure ??= ex;
                if (ex is ForgeProblemException problem && IsProviderProblem(problem))
                {
                    // Razorpay itself is not answering, so the rest would only wait for the same time-out.
                    break;
                }
            }
        }

        return failure is null ? settled : throw new InvalidOperationException($"Checking refunds failed after {settled} were settled.", failure);
    }

    public Task<ProviderRefundSettled> SettleAsync(
        string branchId, string requestId, ProviderRefund refund, string source, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(refund);
        return unitOfWork.InTransactionAsync(ct => SettleInTransactionAsync(branchId, requestId, refund, source, ct), cancellationToken);
    }

    private static bool IsProviderProblem(ForgeProblemException ex) => ex.Code.StartsWith("payment-provider-", StringComparison.Ordinal);

    /// <summary>
    /// Finds the refund at Razorpay, or asks for it, and records what came of it. Safe to repeat. True once it is no longer
    /// waiting.
    /// </summary>
    private async Task<bool> AdvanceAsync(string branchId, PaymentGatewayKeys keys, RefundRequestRow row, bool isNew, CancellationToken cancellationToken)
    {
        var refund = isNew ? null : await LookUpAsync(keys, row, cancellationToken).ConfigureAwait(false);
        if (refund is null)
        {
            if (row.ProviderRefundId is not null)
            {
                // Razorpay made it before but does not show it now. Never ask for the same money twice.
                return false;
            }

            try
            {
                refund = await gateway.CreateRefundAsync(keys, new NewProviderRefund(row.PaymentReference!, row.Id, row.AmountMinor), cancellationToken)
                    .ConfigureAwait(false);
            }
            catch (ForgeProblemException ex) when (ex.Code == "payment-provider-keys-rejected")
            {
                return await FailAsync(branchId, row, ex.Message, cancellationToken).ConfigureAwait(false);
            }
            catch (PaymentGatewayRefusalException ex) when (ex.Status == 409)
            {
                // Razorpay is still working on this very request.
                return false;
            }
            catch (PaymentGatewayRefusalException ex)
            {
                refund = await LookUpAsync(keys, row, cancellationToken).ConfigureAwait(false);
                if (refund is null)
                {
                    return await FailAsync(branchId, row, ex.Message, cancellationToken).ConfigureAwait(false);
                }
            }
        }

        await SettleAsync(branchId, row.Id, refund, "online", cancellationToken).ConfigureAwait(false);
        return refund.Status is "processed" or "failed";
    }

    private async Task<ProviderRefund?> LookUpAsync(PaymentGatewayKeys keys, RefundRequestRow row, CancellationToken cancellationToken)
    {
        try
        {
            return await gateway.FindRefundAsync(keys, row.PaymentReference!, row.Id, cancellationToken).ConfigureAwait(false);
        }
        catch (PaymentGatewayRefusalException)
        {
            return null;
        }
    }

    /// <summary>Razorpay did not take the refund at all, so there is nothing at Razorpay to follow.</summary>
    private Task<bool> FailAsync(string branchId, RefundRequestRow row, string message, CancellationToken cancellationToken) =>
        unitOfWork.InTransactionAsync(
            async ct =>
            {
                await RefundLedger.LockPaymentAsync(ledger, branchId, row.PaymentId, ct).ConfigureAwait(false);
                if (await store.FailAsync(branchId, row.Id, Limit(message), ct).ConfigureAwait(false))
                {
                    await AuditOutcomeAsync(branchId, "payment.refund_failed", row, "online", ct).ConfigureAwait(false);
                }

                return true;
            },
            cancellationToken);

    private async Task<ProviderRefundSettled> SettleInTransactionAsync(
        string branchId, string requestId, ProviderRefund refund, string source, CancellationToken ct)
    {
        if (await store.FindAsync(branchId, requestId, ct).ConfigureAwait(false) is not { } known)
        {
            return new ProviderRefundSettled("unmatched", null);
        }

        // Read again after the lock: the webhook and the answer often arrive together.
        var payment = await RefundLedger.LockPaymentAsync(ledger, branchId, known.PaymentId, ct).ConfigureAwait(false);
        var row = await store.FindAsync(branchId, requestId, ct).ConfigureAwait(false) ?? known;
        if (row.Status is "processed" or "review")
        {
            return new ProviderRefundSettled("duplicate", payment.Id);
        }

        if (refund.Status == "failed")
        {
            if (row.Status == "failed")
            {
                return new ProviderRefundSettled("duplicate", payment.Id);
            }

            await store.UpdateAsync(branchId, row.Id, new RefundRequestOutcome("failed", refund.Id, null, "Razorpay could not send the money back."), ct)
                .ConfigureAwait(false);
            await AuditOutcomeAsync(branchId, "payment.refund_failed", row, source, ct).ConfigureAwait(false);
            await TellOwnerAsync(branchId, row, refund, source, "refund.failed", "matched", ct).ConfigureAwait(false);
            return new ProviderRefundSettled("matched", payment.Id);
        }

        if (refund.Status != "processed")
        {
            if (row.Status == "pending")
            {
                await store.UpdateAsync(branchId, row.Id, new RefundRequestOutcome("pending", refund.Id, null, null), ct).ConfigureAwait(false);
            }

            return new ProviderRefundSettled("matched", payment.Id);
        }

        var input = new RefundInput(row.AmountMinor, row.Reason, row.Deallocations);
        try
        {
            if (refund.AmountMinor != row.AmountMinor)
            {
                throw Problem.Conflict("Razorpay sent back a different amount.");
            }

            await RefundLedger.CheckAsync(ledger, branchId, payment, input, ct).ConfigureAwait(false);
        }
        catch (ForgeProblemException ex)
        {
            var error = Limit($"The money went back, but it could not be recorded: {ex.Message}");
            await store.UpdateAsync(branchId, row.Id, new RefundRequestOutcome("review", refund.Id, null, error), ct).ConfigureAwait(false);
            await AuditOutcomeAsync(branchId, "payment.refund_review", row, source, ct).ConfigureAwait(false);
            await TellOwnerAsync(branchId, row, refund, source, "refund.processed", "unmatched", ct).ConfigureAwait(false);
            return new ProviderRefundSettled("unmatched", payment.Id);
        }

        // Whoever asked for it approved it, or a second person did, whoever brings the news.
        var (recorded, _) = await RefundLedger.WriteAsync(
            ledger, branchId, row.DecidedBy ?? row.CreatedBy, row.CreatedBy, payment, input, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
        await store.UpdateAsync(branchId, row.Id, new RefundRequestOutcome("processed", refund.Id, recorded.Id, null), ct).ConfigureAwait(false);
        await audit.WriteAsync(
            "payment.refunded",
            "refund",
            recorded.Id,
            new Dictionary<string, object?>
            {
                ["paymentId"] = payment.Id,
                ["amountMinor"] = row.AmountMinor,
                ["provider"] = Provider,
                ["requestId"] = row.Id,
            },
            Author(source, branchId),
            ct).ConfigureAwait(false);
        return new ProviderRefundSettled("matched", payment.Id);
    }

    private static AuditActor Author(string source, string branchId) => new($"{source}:{Provider}", "owner", branchId);

    private static string Limit(string message) => message.Length > MaxError ? message[..MaxError] : message;

    private Task AuditOutcomeAsync(string branchId, string action, RefundRequestRow row, string source, CancellationToken ct) =>
        audit.WriteAsync(
            action,
            "payment_refund_request",
            row.Id,
            new Dictionary<string, object?> { ["paymentId"] = row.PaymentId, ["amountMinor"] = row.AmountMinor, ["provider"] = Provider },
            Author(source, branchId),
            ct);

    /// <summary>Puts it on the owner's alerts under the webhook's own event id, so the webhook that follows adds no second one.</summary>
    private Task TellOwnerAsync(
        string branchId, RefundRequestRow row, ProviderRefund refund, string source, string eventType, string reconciliationStatus, CancellationToken ct) =>
        source == "webhook"
            ? Task.CompletedTask
            : store.InsertAlertAsync(
                new RefundAlert(ForgeId.New("pwh"), branchId, eventType, refund.Id, row.PaymentId, refund.AmountMinor, row.Currency, reconciliationStatus), ct);
}
