using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Operations.Application.Inventory;

/// <summary><c>PUT /inventory/{id}/sale-price</c> (management, WF-50): the retail price of an item; null takes it off sale.</summary>
public sealed class SetSalePrice(ICurrentSession currentSession, IUnitOfWork unitOfWork, IInventoryStore store, IAuditWriter audit)
{
    public Task<(SalePriceSet Result, int Version)> ExecuteAsync(string itemId, JsonElement input, string? ifMatch, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var value = Input.Get(input, "salePriceMinor");
        long? price = Input.IsNullish(value) ? null : Input.WholeNumber(value, "salePriceMinor", 0, 1_000_000_000);
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var item = await store.LockSalePriceAsync(itemId, session.BranchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Inventory item not found.");
                EntityVersion.Match(ifMatch, item.Version);
                await store.UpdateSalePriceAsync(item.Id, price, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "inventory.sale_price", "inventory_item", item.Id, new Dictionary<string, object?> { ["from"] = item.SalePriceMinor, ["to"] = price }, cancellationToken: ct)
                    .ConfigureAwait(false);
                return (new SalePriceSet(item.Id, price), item.Version + 1);
            },
            cancellationToken);
    }
}
