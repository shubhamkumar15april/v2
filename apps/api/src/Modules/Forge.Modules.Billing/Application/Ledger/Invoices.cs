using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Billing.Application.Ledger;

/// <summary>
/// Invoice operations of billing.ts: keyset list, detail (members see only their own; trainers never), manual create
/// (optionally idempotent) and void.
/// </summary>
public sealed class Invoices(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IKeysetCursorCodec cursors,
    ILedgerStore store,
    IMemberRecords members,
    IInvoiceRecorder recorder,
    IUnitOfWork unitOfWork,
    IIdempotencyService idempotency,
    IAuditWriter audit,
    IClock clock)
{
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

    /// <summary><c>GET /invoices/{id}</c> with its lines.</summary>
    public async Task<InvoiceDetail> GetAsync(string invoiceId, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        if (actor.Role == "trainer")
        {
            throw Problem.Forbidden("Trainers cannot access invoices.");
        }

        var onlyMember = actor.Role == "member" ? actor.MemberId ?? string.Empty : null;
        var found = await store.InvoiceAsync(actor.BranchId, invoiceId, onlyMember, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing("Invoice not found.");
        var (i, voidReason) = found;
        var lines = await store.InvoiceLinesAsync(i.Id, cancellationToken).ConfigureAwait(false);
        return new InvoiceDetail(
            i.Id, i.Number, i.MemberId, i.MemberCode, i.MemberName, i.IssueDate, i.DueDate, i.Status, i.TotalMinor, i.AllocatedMinor, i.OutstandingMinor,
            i.Currency, i.Version, voidReason, lines);
    }

    /// <summary>
    /// <c>POST /invoices</c>: a manual invoice for a member (1–100 lines, due in 7 days by default). With an
    /// <c>Idempotency-Key</c> it runs once per key; without one it runs in a plain transaction.
    /// </summary>
    public async Task<IdempotentResponse> CreateAsync(JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        Input.RequireObject(input);
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var memberId = Input.RequiredString(Input.Get(input, "memberId"), "memberId", 64);
        var today = GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant()));
        var due = Input.IsTruthy(Input.Get(input, "dueDate")) ? GymCalendar.ParseDate(Input.Day(Input.Get(input, "dueDate"), "dueDate")) : today.PlusDays(7);
        if (Input.Get(input, "lines") is not { ValueKind: JsonValueKind.Array } rawLines || rawLines.GetArrayLength() is 0 or > 100)
        {
            throw Problem.Invalid("Invoice requires at least one valid line item.");
        }

        var lines = rawLines.EnumerateArray().Select(raw =>
        {
            var line = Input.RequireObject(raw);
            return new InvoiceLineInput(
                Input.RequiredString(Input.Get(line, "description"), "description", 300),
                (int)Input.WholeNumber(Input.Get(line, "quantity"), "quantity", 1, int.MaxValue),
                Input.WholeNumber(Input.Get(line, "unitPriceMinor"), "unitPriceMinor"),
                Input.Optional(Input.Get(line, "planVersionId"), "planVersionId", 64));
        }).ToList();

        async Task<IdempotentResponse> SaveAsync(CancellationToken ct)
        {
            var member = await members.FindAsync(memberId, forUpdate: true, active: false, ct).ConfigureAwait(false);
            if (member.Status == "anonymized")
            {
                throw Problem.Conflict("Cannot invoice an anonymized member.");
            }

            var planIds = lines.Where(l => l.PlanVersionId is not null).Select(l => l.PlanVersionId!).Distinct(StringComparer.Ordinal).ToList();
            if (planIds.Count > 0 && await store.BranchPlanVersionCountAsync(branch.Id, planIds, ct).ConfigureAwait(false) != planIds.Count)
            {
                throw Problem.Invalid("Invoice line plan version is outside this branch.");
            }

            var invoice = await recorder.RecordAsync(branch, memberId, today, due, lines, null, branch.Currency, ct).ConfigureAwait(false);
            await audit.WriteAsync("invoice.created", "invoice", invoice.Id, new Dictionary<string, object?> { ["number"] = invoice.Number }, cancellationToken: ct)
                .ConfigureAwait(false);
            return new IdempotentResponse(201, invoice, $"/invoices/{invoice.Id}");
        }

        return string.IsNullOrEmpty(idempotencyKey is null ? null : Input.JsTrim(idempotencyKey))
            ? await unitOfWork.InTransactionAsync(SaveAsync, cancellationToken).ConfigureAwait(false)
            : await idempotency.ExecuteAsync(idempotencyKey, "POST", path, input, SaveAsync, cancellationToken).ConfigureAwait(false);
    }

    /// <summary><c>POST /invoices/{id}/void</c> (management): only invoices with no net allocations.</summary>
    public async Task<InvoiceVoided> VoidAsync(string invoiceId, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var reason = Input.RequiredString(Input.Get(Input.RequireObject(input), "reason"), "reason", 300);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var invoice = (await Ledgers.LockInvoicesAsync(store, actor.BranchId, [invoiceId], ct).ConfigureAwait(false))[0];
                    EntityVersion.Match(ifMatch, invoice.Version);
                    if (invoice.AllocatedMinor != 0)
                    {
                        throw Problem.Conflict("Cannot void an invoice with net allocations.", "invoice-has-allocations");
                    }

                    if (invoice.Status == "void")
                    {
                        throw Problem.Conflict("Invoice is already void.");
                    }

                    await store.VoidInvoiceAsync(invoice.Id, reason, actor.UserId, ct).ConfigureAwait(false);
                    await audit.WriteAsync("invoice.voided", "invoice", invoice.Id, new Dictionary<string, object?> { ["number"] = invoice.Number }, cancellationToken: ct)
                        .ConfigureAwait(false);
                    return new InvoiceVoided(invoice.Id, invoice.Number, "void", reason);
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
