using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using Microsoft.Extensions.Logging;
using NodaTime;

namespace Forge.Modules.Integrations.Application;

/// <summary><c>POST /invoices/{id}/online-payment</c>: open, paid, review, cancelled or expired.</summary>
public sealed record OnlinePayment(
    string Id, string Status, long AmountMinor, string Currency, string? PayUrl, string ExpiresAt, string? PaymentId, bool TestMode);

/// <summary>
/// Port of <c>onlinePayment()</c> (online-payments.ts). <c>{amountMinor}</c> starts: it returns the invoice's waiting link,
/// making it when there is none. <c>{requestId}</c> checks it and records the payment when Razorpay has it;
/// <c>{requestId, cancel: true}</c> stops it. An invoice has one waiting request at a time and money is recorded once per
/// Razorpay id, so no Idempotency-Key is needed. A member reaches only their own invoices, pays all that is still due (an
/// amount they send is ignored) and cannot stop a link: the desk may be collecting with it.
/// </summary>
public sealed partial class OnlinePayments(
    ICurrentSession currentSession,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IPaymentKeys paymentKeys,
    IPaymentGateway gateway,
    IOnlinePaymentStore store,
    CaptureSettlement settlement,
    IClock clock,
    ILogger<OnlinePayments> logger) : IOnlinePaymentCloser
{
    /// <summary>How long a payer has. After that the desk presses Pay now again.</summary>
    private static readonly Duration LinkLifetime = Duration.FromHours(24);

    /// <summary>A link about to expire is replaced rather than shown.</summary>
    private static readonly Duration LinkMinimumRemaining = Duration.FromMinutes(5);

    /// <summary>Razorpay's smallest charge (₹1).</summary>
    private const long MinimumAmountMinor = 100;

    private const string TooSmall = "An online payment must be at least 1.00.";

    /// <summary>However often the screens ask, Razorpay is asked about one link at most this often.</summary>
    private const int CheckIntervalSeconds = 3;

    /// <summary>One branch's share of a job run; the rest waits for the next run.</summary>
    private const int ChecksPerRun = 20;

    public async Task<OnlinePayment> ExecuteAsync(string invoiceId, JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        Input.RequireObject(input);
        var requestId = Input.Optional(Input.Get(input, "requestId"), "requestId", 64);
        var isMember = !actor.Can(Permissions.PaymentsRead);
        long? amountMinor = requestId is null && !isMember ? Input.WholeNumber(Input.Get(input, "amountMinor"), "amountMinor", 1) : null;
        var number = await store.InvoiceNumberAsync(actor.BranchId, invoiceId, isMember, actor.MemberId, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing("Invoice not found.");
        var keys = await paymentKeys.ForBranchAsync(actor.BranchId, cancellationToken).ConfigureAwait(false);

        if (requestId is not null)
        {
            var cancel = Input.Get(input, "cancel") is { ValueKind: JsonValueKind.True };
            if (isMember && cancel)
            {
                throw Problem.Forbidden("Only the front desk can stop an online payment.");
            }

            var known = await store.RequestAsync(actor.BranchId, invoiceId, requestId, cancellationToken).ConfigureAwait(false)
                ?? throw Problem.Missing("Payment request not found.");
            if (known.Status == "open")
            {
                if (cancel)
                {
                    await CancelAsync(actor.BranchId, keys, known, cancellationToken).ConfigureAwait(false);
                }
                else if (keys is not null)
                {
                    await CheckAsync(actor.BranchId, keys, known, number, cancellationToken).ConfigureAwait(false);
                }

                known = await store.RequestAsync(actor.BranchId, invoiceId, requestId, cancellationToken).ConfigureAwait(false) ?? known;
            }

            return Project(known, keys?.KeyId);
        }

        if (keys is null)
        {
            throw Problem.Conflict("Connect Razorpay to take online payments.", "online-payments-not-connected");
        }

        if (amountMinor < MinimumAmountMinor)
        {
            throw Problem.Invalid(TooSmall);
        }

        await throttle.HitAsync("online-payment-start", actor.UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var started = await OpenAsync(actor.BranchId, actor.UserId, invoiceId, amountMinor, cancellationToken).ConfigureAwait(false);
        if (started.Replace)
        {
            // The amount changed, or the old link is about to expire. Close it first: two live links could both be paid.
            await CancelAsync(actor.BranchId, keys, started.Row, cancellationToken).ConfigureAwait(false);
            var closed = await store.RequestAsync(actor.BranchId, invoiceId, started.Row.Id, cancellationToken).ConfigureAwait(false);
            if (closed is { Status: "paid" or "review" })
            {
                return Project(closed, keys.KeyId);
            }

            started = await OpenAsync(actor.BranchId, actor.UserId, invoiceId, amountMinor, cancellationToken).ConfigureAwait(false);
            if (started.Replace)
            {
                throw Problem.Conflict("Another online payment for this invoice was just started. Try again.");
            }
        }

        var row = started.Row;
        if (row.ProviderLinkId is not null)
        {
            await CheckAsync(actor.BranchId, keys, row, number, cancellationToken).ConfigureAwait(false);
        }
        else
        {
            var link = await EnsureLinkAsync(keys, row, number, started.IsNew, cancellationToken).ConfigureAwait(false);
            await ApplyAsync(actor.BranchId, row, link, cancellationToken).ConfigureAwait(false);
        }

        return Project(await store.RequestAsync(actor.BranchId, invoiceId, row.Id, cancellationToken).ConfigureAwait(false) ?? row, keys.KeyId);
    }

    public async Task StopSettledAsync(IReadOnlyCollection<string> invoiceIds, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(invoiceIds);
        if (invoiceIds.Count == 0)
        {
            return;
        }

        try
        {
            var branchId = currentSession.Require().BranchId;
            var rows = await store.SettledElsewhereAsync(branchId, invoiceIds, cancellationToken).ConfigureAwait(false);
            if (rows.Count == 0)
            {
                return;
            }

            var keys = await paymentKeys.ForBranchAsync(branchId, cancellationToken).ConfigureAwait(false);
            foreach (var row in rows)
            {
                await CancelAsync(branchId, keys, row, cancellationToken).ConfigureAwait(false);
            }
        }
#pragma warning disable CA1031 // The desk's own payment is already committed; it never fails because of the provider.
        catch (Exception ex)
#pragma warning restore CA1031
        {
            LogStopFailed(ex is ForgeProblemException problem ? problem.Code : "unexpected");
        }
    }

    /// <summary>
    /// Asks Razorpay about the branch's open links (<c>checkOpenPayments()</c>). Never makes a link: one that was never made
    /// has nobody to pay it. Returns how many were paid.
    /// </summary>
    internal async Task<int> CheckOpenAsync(string branchId, CancellationToken cancellationToken)
    {
        if (await paymentKeys.ForBranchAsync(branchId, cancellationToken).ConfigureAwait(false) is not { } keys)
        {
            return 0;
        }

        var paid = 0;
        Exception? failure = null;
        foreach (var row in await store.ClaimDueAsync(branchId, ChecksPerRun, cancellationToken).ConfigureAwait(false))
        {
            try
            {
                var link = row.ProviderLinkId is { } linkId
                    ? await gateway.GetLinkAsync(keys, linkId, cancellationToken).ConfigureAwait(false)
                    : await gateway.FindLinkAsync(keys, row.Id, cancellationToken).ConfigureAwait(false);
                if (link is not null)
                {
                    await ApplyAsync(branchId, row, link, cancellationToken).ConfigureAwait(false);
                    paid += link.Captured is null ? 0 : 1;
                }
                else if (row.ExpiresAt <= clock.GetCurrentInstant())
                {
                    await store.CloseRequestAsync(row.Id, "expired", null, cancellationToken).ConfigureAwait(false);
                }
            }
#pragma warning disable CA1031 // One link that cannot be read does not hold up the others; the failure is thrown below.
            catch (Exception ex) when (ex is not OperationCanceledException)
#pragma warning restore CA1031
            {
                failure ??= ex;
                if (ex is ForgeProblemException problem && problem.Code.StartsWith("payment-provider-", StringComparison.Ordinal))
                {
                    // Razorpay itself is not answering, so the rest would only wait for the same time-out.
                    break;
                }
            }
        }

        return failure is null ? paid : throw new InvalidOperationException($"Checking online payments failed after {paid} were recorded.", failure);
    }

    private static OnlinePayment Project(PaymentRequestRow row, string? keyId) =>
        new(row.Id, row.Status, row.AmountMinor, row.Currency, row.Status == "open" ? row.PayUrl : null, JsTimestamp.Format(row.ExpiresAt),
            row.PaymentId, PaymentGatewayKeys.IsTest(keyId));

    private sealed record Started(PaymentRequestRow Row, bool IsNew, bool Replace);

    /// <summary>
    /// The invoice's waiting request, or a new one. <c>Replace</c> marks a waiting request that no longer fits. Without an
    /// amount it is for everything still due, read under the invoice's lock.
    /// </summary>
    private Task<Started> OpenAsync(string branchId, string userId, string invoiceId, long? wantedMinor, CancellationToken cancellationToken) =>
        unitOfWork.InTransactionAsync(
            async ct =>
            {
                var invoice = await store.LockPayableAsync(branchId, invoiceId, ct).ConfigureAwait(false) ?? throw Problem.Missing("Invoice not found.");
                if (invoice.MemberStatus == "anonymized")
                {
                    throw Problem.Conflict("Cannot record payment for an anonymized member.");
                }

                if (invoice.Status == "void" || invoice.DueMinor <= 0)
                {
                    throw Problem.Conflict("This invoice has nothing left to pay.");
                }

                var amountMinor = wantedMinor ?? invoice.DueMinor;
                if (amountMinor > invoice.DueMinor)
                {
                    throw Problem.Invalid("Allocation exceeds invoice outstanding balance.");
                }

                if (amountMinor < MinimumAmountMinor)
                {
                    throw Problem.Invalid(TooSmall);
                }

                var now = clock.GetCurrentInstant();
                if (await store.WaitingAsync(branchId, invoiceId, ct).ConfigureAwait(false) is { } waiting)
                {
                    var fits = waiting.AmountMinor == amountMinor && waiting.ExpiresAt - now > LinkMinimumRemaining;
                    return new Started(waiting, IsNew: false, Replace: !fits);
                }

                var request = new NewPaymentRequest(ForgeId.New("opr"), branchId, invoiceId, amountMinor, invoice.Currency, now + LinkLifetime, userId);
                var row = await store.InsertRequestAsync(request, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "payment.online_requested",
                    "payment_request",
                    row.Id,
                    new Dictionary<string, object?> { ["invoiceId"] = invoiceId, ["amountMinor"] = amountMinor, ["currency"] = invoice.Currency },
                    cancellationToken: ct).ConfigureAwait(false);
                return new Started(row, IsNew: true, Replace: false);
            },
            cancellationToken);

    /// <summary>Asks Razorpay for the request's link. Safe to repeat: the request id is the link's unique reference.</summary>
    private async Task<PaymentLink> EnsureLinkAsync(PaymentGatewayKeys keys, PaymentRequestRow row, string number, bool isNew, CancellationToken cancellationToken)
    {
        var link = isNew ? null : await gateway.FindLinkAsync(keys, row.Id, cancellationToken).ConfigureAwait(false);
        if (link is null)
        {
            try
            {
                link = await gateway.CreateLinkAsync(
                    keys,
                    new NewPaymentLink(
                        row.Id, row.AmountMinor, row.Currency, $"Invoice {number}", row.ExpiresAt,
                        new Dictionary<string, string> { ["forge_invoice_id"] = row.InvoiceId, ["forge_invoice_number"] = number }),
                    cancellationToken).ConfigureAwait(false);
            }
            catch (PaymentGatewayRefusalException refusal)
            {
                // Another desk may have made it a moment ago; anything else is a real refusal, told in Razorpay's own words.
                link = await gateway.FindLinkAsync(keys, row.Id, cancellationToken).ConfigureAwait(false);
                if (link is null)
                {
                    await store.CloseRequestAsync(row.Id, "cancelled", refusal.Message, cancellationToken).ConfigureAwait(false);
                    throw new ForgeProblemException(409, "payment-provider-refused", $"Razorpay refused the payment: {refusal.Message}");
                }
            }
        }

        await store.SaveLinkAsync(row.Id, link, cancellationToken).ConfigureAwait(false);
        return link;
    }

    private async Task CheckAsync(string branchId, PaymentGatewayKeys keys, PaymentRequestRow row, string number, CancellationToken cancellationToken)
    {
        if (row.ProviderLinkId is null)
        {
            var link = await EnsureLinkAsync(keys, row, number, isNew: false, cancellationToken).ConfigureAwait(false);
            await ApplyAsync(branchId, row, link, cancellationToken).ConfigureAwait(false);
        }
        else if (await store.ClaimCheckAsync(row.Id, CheckIntervalSeconds, cancellationToken).ConfigureAwait(false))
        {
            var link = await gateway.GetLinkAsync(keys, row.ProviderLinkId, cancellationToken).ConfigureAwait(false);
            await ApplyAsync(branchId, row, link, cancellationToken).ConfigureAwait(false);
        }
    }

    private async Task ApplyAsync(string branchId, PaymentRequestRow row, PaymentLink link, CancellationToken cancellationToken)
    {
        if (link.Captured is { } captured)
        {
            await SettleAsync(branchId, row, captured, cancellationToken).ConfigureAwait(false);
        }
        else if (link.Status is "cancelled" or "expired")
        {
            await store.CloseRequestAsync(row.Id, link.Status, null, cancellationToken).ConfigureAwait(false);
        }
    }

    /// <summary>Stops a link so it can no longer be paid. If it was paid a moment earlier, that payment is recorded instead.</summary>
    private async Task CancelAsync(string branchId, PaymentGatewayKeys? keys, PaymentRequestRow row, CancellationToken cancellationToken)
    {
        if (row.Status != "open")
        {
            return;
        }

        if (keys is not null)
        {
            var linkId = row.ProviderLinkId ?? (await gateway.FindLinkAsync(keys, row.Id, cancellationToken).ConfigureAwait(false))?.Id;
            if (linkId is not null)
            {
                try
                {
                    await gateway.CancelLinkAsync(keys, linkId, cancellationToken).ConfigureAwait(false);
                }
                catch (PaymentGatewayRefusalException)
                {
                    var link = await gateway.GetLinkAsync(keys, linkId, cancellationToken).ConfigureAwait(false);
                    if (link.Status == "created")
                    {
                        throw new ForgeProblemException(409, "payment-in-progress", "The payment is still in progress.");
                    }

                    await ApplyAsync(branchId, row, link, cancellationToken).ConfigureAwait(false);
                    return;
                }
            }
        }

        await store.CloseRequestAsync(row.Id, "cancelled", null, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Records a payment read from Razorpay itself, for a branch whose webhook is late or was never set up.</summary>
    private Task<bool> SettleAsync(string branchId, PaymentRequestRow row, CapturedPayment captured, CancellationToken cancellationToken) =>
        unitOfWork.InTransactionAsync(
            async ct =>
            {
                const string recordedBy = $"online:{RazorpayWebhook.Provider}";
                var result = await settlement.SettleAsync(
                    branchId, new Capture(row.InvoiceId, null, captured.Id, captured.AmountMinor, row.Currency, recordedBy), ct).ConfigureAwait(false);
                await store.FinishRequestAsync(branchId, row.Id, result.RequestStatus, captured.Id, result.PaymentId, ct).ConfigureAwait(false);
                if (result.Status == "unmatched")
                {
                    // Puts the money on the owner's alerts, exactly like a webhook that matches no open invoice.
                    var summary = JsonSerializer.Serialize(new Dictionary<string, string>
                    {
                        ["eventType"] = "payment_link.checked",
                        ["invoiceId"] = row.InvoiceId,
                        ["externalRef"] = captured.Id,
                    });
                    await store.InsertUnmatchedCheckAsync(
                        ForgeId.New("pwh"), branchId, row.InvoiceId, captured.Id, captured.AmountMinor, row.Currency, summary, ct).ConfigureAwait(false);
                }

                await audit.WriteAsync(
                    "payment.online_confirmed",
                    "payment_request",
                    row.Id,
                    new Dictionary<string, object?> { ["provider"] = RazorpayWebhook.Provider, ["status"] = result.Status, ["paymentId"] = result.PaymentId },
                    new AuditActor(recordedBy, "owner", branchId),
                    ct).ConfigureAwait(false);
                return true;
            },
            cancellationToken);

    [LoggerMessage(Level = LogLevel.Warning, Message = "A waiting online payment could not be stopped ({Reason}).")]
    private partial void LogStopFailed(string reason);
}
