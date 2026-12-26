using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Billing.Application.Sales;

/// <summary><c>POST /sales</c> (201).</summary>
public sealed record SaleCreated(RecordedInvoice Invoice, string MemberId);

/// <summary>A stock item locked for a sale; a null price means it is not for sale.</summary>
public sealed record SaleItemRow(string Id, string Name, long? SalePriceMinor, string Currency);

public sealed record SaleMovement(string Id, string BranchId, string ItemId, long Delta, string InvoiceNumber, string CreatedBy, Instant CreatedAt);

/// <summary>Stock reads and movements a sale needs (backoffice.ts SQL).</summary>
public interface ICounterSaleStore
{
    /// <summary>The items, row-locked in id order, so two sales never spend the same stock.</summary>
    Task<IReadOnlyList<SaleItemRow>> LockItemsAsync(string branchId, IReadOnlyList<string> itemIds, CancellationToken cancellationToken);

    /// <summary>Stock on hand by item id; an item that never moved is absent.</summary>
    Task<IReadOnlyDictionary<string, long>> OnHandAsync(string branchId, IReadOnlyList<string> itemIds, CancellationToken cancellationToken);

    Task InsertMovementAsync(SaleMovement movement, CancellationToken cancellationToken);
}

/// <summary>
/// Product sales at the desk (WF-50, backoffice.ts): one transaction raises an open invoice at the current sale prices
/// and moves the stock out. Stock may never go negative. The payment is recorded separately.
/// </summary>
public sealed class CounterSales(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IMemberRecords members,
    IInvoiceRecorder invoices,
    ICounterSaleStore store,
    IIdempotencyService idempotency,
    IAuditWriter audit,
    IClock clock)
{
    public async Task<IdempotentResponse> CreateAsync(JsonElement input, string? idempotencyKey, string path, CancellationToken cancellationToken)
    {
        var memberId = Input.RequiredString(Input.Get(input, "memberId"), "memberId", 64);
        var quantities = Quantities(Input.Get(input, "lines"));
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var actor = currentSession.Require();
        var today = GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant()));
        return await idempotency.ExecuteAsync(
            idempotencyKey,
            "POST",
            path,
            input,
            async ct =>
            {
                var member = await members.FindAsync(memberId, forUpdate: false, active: true, ct).ConfigureAwait(false);
                var items = await SellableAsync(branch, quantities, ct).ConfigureAwait(false);
                var invoice = await invoices.RecordAsync(
                    branch,
                    member.Id,
                    today,
                    today.PlusDays(7),
                    quantities.Select(line => new InvoiceLineInput(items[line.Key].Name, line.Value, items[line.Key].SalePriceMinor!.Value, null)).ToList(),
                    membershipId: null,
                    branch.Currency,
                    ct).ConfigureAwait(false);
                var now = clock.GetCurrentInstant();
                foreach (var (itemId, quantity) in quantities)
                {
                    await store.InsertMovementAsync(
                        new SaleMovement(ForgeId.New("imv"), branch.Id, itemId, -quantity, invoice.Number, actor.UserId, now), ct).ConfigureAwait(false);
                }

                var lines = quantities.Select(line => new Dictionary<string, object?> { ["itemId"] = line.Key, ["quantity"] = line.Value }).ToList();
                await audit.WriteAsync(
                    "sale.created", "invoice", invoice.Id, new Dictionary<string, object?> { ["memberId"] = member.Id, ["lines"] = lines }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return new IdempotentResponse(201, new SaleCreated(invoice, member.Id), $"/invoices/{invoice.Id}");
            },
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>The requested quantity per item (repeated lines are added up), in the order the rows are locked.</summary>
    private static SortedDictionary<string, int> Quantities(JsonElement? value)
    {
        if (value is not { ValueKind: JsonValueKind.Array } lines || lines.GetArrayLength() is 0 or > 50)
        {
            throw Problem.Invalid("A sale requires between 1 and 50 lines.");
        }

        var quantities = new SortedDictionary<string, int>(StringComparer.Ordinal);
        foreach (var raw in lines.EnumerateArray())
        {
            var line = Input.RequireObject(raw);
            var itemId = Input.RequiredString(Input.Get(line, "itemId"), "itemId", 64);
            var quantity = (int)Input.WholeNumber(Input.Get(line, "quantity"), "quantity", 1, 1000);
            quantities[itemId] = quantities.GetValueOrDefault(itemId) + quantity;
        }

        return quantities;
    }

    private async Task<Dictionary<string, SaleItemRow>> SellableAsync(BranchInfo branch, SortedDictionary<string, int> quantities, CancellationToken cancellationToken)
    {
        var itemIds = quantities.Keys.ToArray();
        var items = await store.LockItemsAsync(branch.Id, itemIds, cancellationToken).ConfigureAwait(false);
        if (items.Count != itemIds.Length)
        {
            throw Problem.Missing("Inventory item not found.");
        }

        var onHand = await store.OnHandAsync(branch.Id, itemIds, cancellationToken).ConfigureAwait(false);
        foreach (var item in items)
        {
            if (item.SalePriceMinor is null)
            {
                throw Problem.Conflict($"{item.Name} has no sale price.", "not-for-sale");
            }

            if (item.Currency != branch.Currency)
            {
                throw Problem.Conflict($"{item.Name} is priced in another currency.");
            }

            if (onHand.GetValueOrDefault(item.Id) < quantities[item.Id])
            {
                throw Problem.Conflict($"Not enough {item.Name} in stock.", "negative-stock");
            }
        }

        return items.ToDictionary(item => item.Id, StringComparer.Ordinal);
    }
}
