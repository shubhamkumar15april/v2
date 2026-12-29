using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>
/// Invoice operations of billing.ts: keyset list, detail (members see only their own; trainers never)
/// and void. Invoices are raised by enrolment, renewal and counter sales, never by hand.
/// </summary>
public sealed class Invoices(
    ICurrentSession currentSession,
    IKeysetCursorCodec cursors,
    ILedgerStore store,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IOnlinePaymentCloser onlinePayments,
    IApprovals approvals) : IApprovedAction
{
    public string Kind => ApprovalKinds.Void;

    /// <summary><c>GET /invoices</c>: newest issue date first; <c>status=outstanding</c> means unpaid and not void.</summary>
    public async Task<InvoicePage> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("status", "memberId", "q", "from", "to", "cursor", "limit");
        var actor = currentSession.Require();
        var status = Ledgers.Trimmed(query.Get("status"));
        var memberId = Ledgers.Trimmed(query.Get("memberId"));
        var pattern = cursors.IlikePattern(query.Get("q"));
        var from = Input.QueryDay(Ledgers.Trimmed(query.Get("from")), "from");
        var to = Input.QueryDay(Ledgers.Trimmed(query.Get("to")), "to");
        var pageSize = Input.Limit(query.Get("limit"));
        var filterKey = cursors.FilterKey("invoices", status, memberId, pattern, from, to);
        var after = cursors.Decode<InvoiceCursor>(query.Get("cursor"), filterKey);
        var rows = await store.InvoicesAsync(new InvoiceFilter(actor.BranchId, status, memberId, pattern, from, to), after, pageSize + 1, cancellationToken)
            .ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new InvoiceCursor(row.IssueDate, row.Id));
        return new InvoicePage(page.Items, page.NextCursor);
    }

    /// <summary><c>GET /invoices/{id}</c> with its lines, the payments applied to it and any membership discount.</summary>
    public async Task<InvoiceDetail> GetAsync(string invoiceId, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var ownOnly = !actor.Can(Permissions.PaymentsRead);
        if (ownOnly && actor.Role != Roles.Member)
        {
            throw Problem.Forbidden("Trainers cannot access invoices.");
        }

        var onlyMember = ownOnly ? actor.MemberId ?? string.Empty : null;
        var found = await store.InvoiceAsync(actor.BranchId, invoiceId, onlyMember, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing("Invoice not found.");
        var (i, voidReason, issuedAs) = found;
        var lines = await store.InvoiceLinesAsync(i.Id, cancellationToken).ConfigureAwait(false);
        var payments = await store.InvoicePaymentsAsync(actor.BranchId, i.Id, cancellationToken).ConfigureAwait(false);
        var discount = await store.InvoiceDiscountAsync(actor.BranchId, i.Id, cancellationToken).ConfigureAwait(false);

        // The desk picks up a payment link somebody is still paying; members only see payments.
        var waiting = onlyMember is null ? await store.WaitingOnlinePaymentAsync(actor.BranchId, i.Id, cancellationToken).ConfigureAwait(false) : null;
        return new InvoiceDetail(
            i.Id, i.Number, i.MemberId, i.MemberCode, i.MemberName, i.IssueDate, i.DueDate, i.Status, i.TotalMinor, i.AllocatedMinor, i.OutstandingMinor,
            i.Currency, i.Version, voidReason, issuedAs, lines, discount, payments, waiting);
    }

    /// <summary>
    /// <c>POST /invoices/{id}/void</c> (management): only invoices with no net allocations. An amount over the organization's
    /// limit waits for a second person instead.
    /// </summary>
    public async Task<(InvoiceVoided? Voided, Approval? Waiting)> VoidAsync(string invoiceId, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var reason = Input.RequiredString(Input.Get(Input.RequireObject(input), "reason"), "reason", 300);
        var (voided, waiting) = await unitOfWork.InTransactionAsync<(InvoiceVoided? Voided, Approval? Waiting)>(
                async ct =>
                {
                    var invoice = await VoidableAsync(invoiceId, version => EntityVersion.Match(ifMatch, version), ct).ConfigureAwait(false);
                    if (!await approvals.OverLimitAsync(Kind, invoice.TotalMinor, invoice.Currency, ct).ConfigureAwait(false))
                    {
                        return (await WriteVoidAsync(invoice, reason, ct).ConfigureAwait(false), null);
                    }

                    return (null, await approvals.AskAsync(
                            new NewApproval(
                                Kind, actor.BranchId, $"Invoice {invoice.Number}", new AskedVoid(invoice.Id, reason), invoice.Id, reason, invoice.TotalMinor,
                                invoice.Currency),
                            ct)
                        .ConfigureAwait(false));
                },
                cancellationToken)
            .ConfigureAwait(false);
        if (voided is not null)
        {
            await onlinePayments.StopSettledAsync([voided.Id], cancellationToken).ConfigureAwait(false);
        }

        return (voided, waiting);
    }

    /// <summary>An approved void: the invoice is checked again and voided now.</summary>
    public async Task<Func<CancellationToken, Task<object?>>?> CarryOutAsync(JsonElement payload, string askedBy, CancellationToken cancellationToken)
    {
        var asked = payload.Deserialize<AskedVoid>(JsonSerializerOptions.Web)!;
        var invoice = await VoidableAsync(asked.InvoiceId, null, cancellationToken).ConfigureAwait(false);
        await WriteVoidAsync(invoice, asked.Reason, cancellationToken).ConfigureAwait(false);
        return async ct =>
        {
            await onlinePayments.StopSettledAsync([invoice.Id], ct).ConfigureAwait(false);
            return null;
        };
    }

    private async Task<LockedInvoice> VoidableAsync(string invoiceId, Action<int>? check, CancellationToken ct)
    {
        var invoice = (await Ledgers.LockInvoicesAsync(store, currentSession.Require().BranchId, [invoiceId], ct).ConfigureAwait(false))[0];
        check?.Invoke(invoice.Version);
        if (invoice.AllocatedMinor != 0)
        {
            throw Problem.Conflict("Cannot void an invoice with net allocations.", "invoice-has-allocations");
        }

        return invoice.Status == "void" ? throw Problem.Conflict("Invoice is already void.") : invoice;
    }

    private async Task<InvoiceVoided> WriteVoidAsync(LockedInvoice invoice, string reason, CancellationToken ct)
    {
        await store.VoidInvoiceAsync(invoice.Id, reason, currentSession.Require().UserId, ct).ConfigureAwait(false);
        await audit.WriteAsync("invoice.voided", "invoice", invoice.Id, new Dictionary<string, object?> { ["number"] = invoice.Number }, cancellationToken: ct)
            .ConfigureAwait(false);
        return new InvoiceVoided(invoice.Id, invoice.Number, "void", reason);
    }

    private sealed record AskedVoid(string InvoiceId, string Reason);
}
