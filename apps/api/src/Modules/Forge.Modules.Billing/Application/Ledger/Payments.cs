using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>Ledger helpers shared by invoices and payments (billing.ts).</summary>
internal static class Ledgers
{
    /// <summary><c>value?.trim() || null</c>.</summary>
    public static string? Trimmed(string? value)
    {
        var trimmed = value is null ? null : Input.JsTrim(value);
        return string.IsNullOrEmpty(trimmed) ? null : trimmed;
    }

    /// <summary><c>lockInvoices()</c>: 404 "Invoice not found." unless every id is an invoice of the branch.</summary>
    public static async Task<IReadOnlyList<LockedInvoice>> LockInvoicesAsync(ILedgerStore store, string branchId, IEnumerable<string> ids, CancellationToken ct)
    {
        var unique = ids.Distinct(StringComparer.Ordinal).ToList();
        if (unique.Count == 0)
        {
            return [];
        }

        var rows = await store.LockInvoicesAsync(branchId, unique, ct).ConfigureAwait(false);
        return rows.Count == unique.Count ? rows : throw Problem.Missing("Invoice not found.");
    }

    /// <summary><c>amountRows()</c>: up to 100 <c>{invoiceId, amountMinor ≥ 1}</c> rows; required means at least one.</summary>
    public static List<AllocationRequest> AmountRows(JsonElement? raw, bool required)
    {
        if (Input.IsNullish(raw) && !required)
        {
            return [];
        }

        if (raw is not { ValueKind: JsonValueKind.Array } array || array.GetArrayLength() > 100 || (required && array.GetArrayLength() == 0))
        {
            throw Problem.Invalid("At least one positive allocation is required.");
        }

        return array.EnumerateArray().Select(value =>
        {
            var row = Input.RequireObject(value);
            return new AllocationRequest(
                Input.RequiredString(Input.Get(row, "invoiceId"), "invoiceId", 64),
                Input.WholeNumber(Input.Get(row, "amountMinor"), "amountMinor", 1));
        }).ToList();
    }

    /// <summary>
    /// <c>checkAllocation()</c>: every request targets a payable invoice of the payment's member and currency, stays within
    /// the payment's available credit and the invoice's outstanding balance. Initial (recording) failures are 422; later
    /// allocations are 409 with a code. Returns the credit left.
    /// </summary>
    public static long CheckAllocation(
        IReadOnlyList<LockedInvoice> invoices, IReadOnlyList<AllocationRequest> requests, string memberId, string currency, long available, bool initial)
    {
        var byId = invoices.ToDictionary(i => i.Id, StringComparer.Ordinal);
        var totals = new Dictionary<string, long>(StringComparer.Ordinal);
        var remaining = available;
        foreach (var request in requests)
        {
            if (!byId.TryGetValue(request.InvoiceId, out var invoice) || invoice.MemberId != memberId || invoice.Currency != currency || invoice.Status == "void")
            {
                throw Problem.Invalid("Allocation invoice must belong to the same member and currency and be payable.");
            }

            var batched = request.AmountMinor + totals.GetValueOrDefault(invoice.Id);
            remaining -= request.AmountMinor;
            if (remaining < 0)
            {
                throw initial
                    ? Problem.Invalid("Allocation exceeds remaining payment.")
                    : Problem.Conflict("Requested allocation exceeds unallocated payment credit.", "insufficient-unallocated");
            }

            if (batched > invoice.TotalMinor - invoice.AllocatedMinor)
            {
                throw initial
                    ? Problem.Invalid("Allocation exceeds invoice outstanding balance.")
                    : Problem.Conflict("Allocation exceeds invoice outstanding balance.", "over-allocation");
            }

            totals[invoice.Id] = batched;
        }

        return remaining;
    }

    /// <summary>Allocation rows with new ids; refund deallocations are stored negative.</summary>
    public static List<AllocationRow> Rows(IEnumerable<AllocationRequest> requests, bool refund) =>
        requests.Select(r => new AllocationRow(r.InvoiceId, refund ? -r.AmountMinor : r.AmountMinor, ForgeId.New("al"))).ToList();
}

/// <summary>
/// Payment operations of billing.ts: keyset list, detail, record (auto-allocating oldest-due invoices first unless
/// allocations are given), allocate credit, and refunds that may deallocate. Every write needs an <c>Idempotency-Key</c>.
/// </summary>
public sealed partial class Payments(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IKeysetCursorCodec cursors,
    ILedgerStore store,
    IMemberRecords members,
    IIdempotencyService idempotency,
    IAuditWriter audit,
    IOwnerStepUp stepUp,
    IClock clock)
{
    private static readonly string[] Methods = ["cash", "card_manual", "bank_transfer", "upi_manual", "other"];

    /// <summary><c>GET /payments</c>: newest received first; date filters use the branch's local day.</summary>
    public async Task<PaymentPage> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("memberId", "q", "from", "to", "cursor", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var memberId = Ledgers.Trimmed(query.Get("memberId"));
        var pattern = cursors.IlikePattern(query.Get("q"));
        var from = Input.QueryDay(Ledgers.Trimmed(query.Get("from")), "from");
        var to = Input.QueryDay(Ledgers.Trimmed(query.Get("to")), "to");
        var pageSize = Input.Limit(query.Get("limit"));
        var filterKey = cursors.FilterKey("payments", memberId, pattern, from, to);
        var after = cursors.Decode<PaymentCursor>(query.Get("cursor"), filterKey);
        var rows = await store.PaymentsAsync(new PaymentFilter(branch.Id, memberId, pattern, from, to, branch.TimeZone), after, pageSize + 1, cancellationToken)
            .ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new PaymentCursor(row.ReceivedAt, row.Id));
        return new PaymentPage(page.Items, page.NextCursor);
    }

    /// <summary><c>GET /payments/{id}</c> with its allocations and refunds.</summary>
    public async Task<PaymentDetail> GetAsync(string paymentId, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var p = await store.PaymentAsync(actor.BranchId, paymentId, cancellationToken).ConfigureAwait(false) ?? throw Problem.Missing("Payment not found.");
        var allocations = await store.PaymentAllocationsAsync(p.Id, cancellationToken).ConfigureAwait(false);
        var refunds = await store.PaymentRefundsAsync(p.Id, cancellationToken).ConfigureAwait(false);
        return new PaymentDetail(
            p.Id, p.MemberId, p.MemberCode, p.MemberName, p.AmountMinor, p.NetAllocatedMinor, p.RefundedMinor, p.UnallocatedMinor, p.Currency, p.Method,
            p.ReceivedAt, p.ExternalReference, allocations, refunds, PaymentDisclaimer.Text);
    }

    /// <summary><c>POST /payments</c>.</summary>
    /// <summary>Clock skew allowed between the desk device and the server before a receipt counts as future-dated.</summary>
    private static readonly Duration FutureReceiptTolerance = Duration.FromMinutes(5);

    public async Task<IdempotentResponse> RecordAsync(JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        Input.RequireObject(input);
        var memberId = Input.RequiredString(Input.Get(input, "memberId"), "memberId", 64);
        var amountMinor = Input.WholeNumber(Input.Get(input, "amountMinor"), "amountMinor", 1);
        var currency = Input.RequiredString(Input.Get(input, "currency"), "currency", 3).ToUpperInvariant();
        if (!CurrencyPattern().IsMatch(currency))
        {
            throw Problem.Invalid("Invalid currency.");
        }

        var method = Input.Choice(Input.Get(input, "method"), "method", Methods);
        var receivedAt = Input.IsTruthy(Input.Get(input, "receivedAt"))
            ? JsTimestamp.Parse(Input.Instant(Input.Get(input, "receivedAt"), "receivedAt"))
            : clock.GetCurrentInstant();
        var externalReference = Input.Optional(Input.Get(input, "externalReference"), "externalReference", 128);
        var explicitRows = Ledgers.AmountRows(Input.Get(input, "allocations"), required: false);
        if (receivedAt > clock.GetCurrentInstant() + FutureReceiptTolerance)
        {
            throw Problem.Invalid("receivedAt cannot be in the future.");
        }

        if (currency != (await branches.CurrentAsync(cancellationToken).ConfigureAwait(false)).Currency)
        {
            throw Problem.Invalid("Payment currency must match the branch currency.");
        }

        return await idempotency.ExecuteAsync(
                idempotencyKey,
                "POST",
                path,
                input,
                async ct =>
                {
                    var member = await members.FindAsync(memberId, forUpdate: true, active: false, ct).ConfigureAwait(false);
                    if (member.Status == "anonymized")
                    {
                        throw Problem.Conflict("Cannot record payment for an anonymized member.");
                    }

                    var paymentId = ForgeId.New("pay");
                    var remaining = amountMinor;
                    var candidates = explicitRows.Count > 0
                        ? explicitRows.Select(r => r.InvoiceId).ToList()
                        : (await store.PayableInvoiceIdsAsync(actor.BranchId, memberId, currency, ct).ConfigureAwait(false)).ToList();
                    var invoices = await Ledgers.LockInvoicesAsync(store, actor.BranchId, candidates, ct).ConfigureAwait(false);
                    var requests = new List<AllocationRequest>(explicitRows);
                    if (explicitRows.Count > 0)
                    {
                        remaining = Ledgers.CheckAllocation(invoices, explicitRows, memberId, currency, remaining, initial: true);
                    }
                    else
                    {
                        foreach (var invoice in invoices)
                        {
                            if (remaining <= 0)
                            {
                                break;
                            }

                            var outstanding = invoice.TotalMinor - invoice.AllocatedMinor;
                            if (invoice.Status is "void" or "paid" || outstanding <= 0)
                            {
                                continue;
                            }

                            var amount = Math.Min(remaining, outstanding);
                            remaining -= amount;
                            requests.Add(new AllocationRequest(invoice.Id, amount));
                        }
                    }

                    var now = clock.GetCurrentInstant();
                    await store.InsertPaymentAsync(
                            new NewPayment(paymentId, actor.BranchId, memberId, amountMinor, currency, method, receivedAt, externalReference, actor.UserId, now), ct)
                        .ConfigureAwait(false);
                    var allocations = Ledgers.Rows(requests, refund: false);
                    await store.InsertAllocationsAsync(actor.BranchId, paymentId, allocations, null, null, actor.UserId, ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "payment.recorded", "payment", paymentId, new Dictionary<string, object?> { ["amountMinor"] = amountMinor, ["currency"] = currency },
                            cancellationToken: ct)
                        .ConfigureAwait(false);
                    var payment = new RecordedPayment(paymentId, memberId, amountMinor, amountMinor - remaining, remaining, currency, method);
                    return new IdempotentResponse(201, new PaymentRecorded(payment, allocations), $"/payments/{paymentId}");
                },
                cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary><c>POST /payments/{id}/allocate</c>: spends unallocated credit on invoices.</summary>
    public async Task<IdempotentResponse> AllocateAsync(string paymentId, JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        Input.RequireObject(input);
        var requests = Ledgers.AmountRows(Input.Get(input, "allocations"), required: true);
        return await idempotency.ExecuteAsync(
                idempotencyKey,
                "POST",
                path,
                input,
                async ct =>
                {
                    var payment = await LockPaymentAsync(actor.BranchId, paymentId, ct).ConfigureAwait(false);
                    var invoices = await Ledgers.LockInvoicesAsync(store, actor.BranchId, requests.Select(r => r.InvoiceId), ct).ConfigureAwait(false);
                    var ledger = await store.LedgerAsync(payment.Id, ct).ConfigureAwait(false);
                    var available = payment.AmountMinor - ledger.Allocated - ledger.Refunded;
                    var remaining = Ledgers.CheckAllocation(invoices, requests, payment.MemberId, payment.Currency, available, initial: false);
                    await store.InsertAllocationsAsync(actor.BranchId, payment.Id, Ledgers.Rows(requests, refund: false), null, null, actor.UserId, ct)
                        .ConfigureAwait(false);
                    return new IdempotentResponse(200, new PaymentAllocated(payment.Id, remaining));
                },
                cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// <c>POST /payments/{id}/refunds</c> (owners): refunds up to the unrefunded amount; any part beyond unallocated
    /// credit must be deallocated from invoices in the same request.
    /// </summary>
    public async Task<IdempotentResponse> RefundAsync(string paymentId, JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        Input.RequireObject(input);
        var amountMinor = Input.WholeNumber(Input.Get(input, "amountMinor"), "amountMinor", 1);
        var reason = Input.RequiredString(Input.Get(input, "reason"), "reason", 300);
        var deallocations = Ledgers.AmountRows(Input.Get(input, "deallocations"), required: false);

        // Money leaves the business: the Owner re-authenticates (password, plus MFA when enrolled).
        await stepUp.VerifyAsync(input, "payment.refund", cancellationToken).ConfigureAwait(false);
        return await idempotency.ExecuteAsync(
                idempotencyKey,
                "POST",
                path,
                OwnerStepUpFields.Without(input),
                async ct =>
                {
                    var payment = await LockPaymentAsync(actor.BranchId, paymentId, ct).ConfigureAwait(false);
                    await Ledgers.LockInvoicesAsync(store, actor.BranchId, deallocations.Select(d => d.InvoiceId), ct).ConfigureAwait(false);
                    var ledger = await store.LedgerAsync(payment.Id, ct).ConfigureAwait(false);
                    var original = payment.AmountMinor;
                    if (amountMinor > original - ledger.Refunded)
                    {
                        throw Problem.Conflict("Refund exceeds remaining refundable amount.", "refund-exceeds-payment");
                    }

                    var credit = original - ledger.Allocated - ledger.Refunded;
                    var required = amountMinor > credit ? amountMinor - credit : 0;
                    var deallocated = deallocations.Sum(d => d.AmountMinor);
                    if (required != deallocated)
                    {
                        throw Problem.Invalid("Deallocation sum must equal the portion of the refund exceeding unallocated credit.");
                    }

                    var byInvoice = new Dictionary<string, long>(ledger.AllocationByInvoice, StringComparer.Ordinal);
                    foreach (var item in deallocations)
                    {
                        var balance = byInvoice.GetValueOrDefault(item.InvoiceId) - item.AmountMinor;
                        if (balance < 0)
                        {
                            throw Problem.Invalid("Deallocation exceeds the net amount allocated to an invoice from this payment.");
                        }

                        byInvoice[item.InvoiceId] = balance;
                    }

                    var refund = new RefundRecord(ForgeId.New("ref"), payment.Id, amountMinor, reason);
                    await store.InsertRefundAsync(actor.BranchId, refund, actor.UserId, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                    var negative = Ledgers.Rows(deallocations, refund: true);
                    await store.InsertAllocationsAsync(actor.BranchId, payment.Id, negative, refund.Id, reason, actor.UserId, ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "payment.refunded", "refund", refund.Id, new Dictionary<string, object?> { ["paymentId"] = payment.Id, ["amountMinor"] = amountMinor },
                            cancellationToken: ct)
                        .ConfigureAwait(false);
                    return new IdempotentResponse(
                        201,
                        new PaymentRefunded(refund, negative, original - ledger.Refunded - amountMinor, credit + deallocated - amountMinor),
                        $"/payments/{payment.Id}");
                },
                cancellationToken)
            .ConfigureAwait(false);
    }

    private async Task<LockedPayment> LockPaymentAsync(string branchId, string paymentId, CancellationToken ct) =>
        await store.LockPaymentAsync(branchId, paymentId, ct).ConfigureAwait(false) ?? throw Problem.Missing("Payment not found.");

    [GeneratedRegex("^[A-Z]{3}$")]
    private static partial Regex CurrencyPattern();
}
