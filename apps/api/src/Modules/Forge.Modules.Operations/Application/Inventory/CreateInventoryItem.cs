using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Operations.Domain;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Operations.Application.Inventory;

/// <summary>
/// <c>POST /inventory</c> (management). Defaults: category "General", unit "pcs", supplier "". Validation order:
/// name, category, unit, reorderThreshold, supplier, unitCostMinor.
/// </summary>
public sealed class CreateInventoryItem(IBranchDirectory branches, IUnitOfWork unitOfWork, IInventoryStore store, IAuditWriter audit, IClock clock)
{
    public async Task<InventoryItemCreated> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var name = Input.RequiredString(Input.Get(input, "name"), "name");
        var id = ForgeId.New("invt");
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var category = Input.Optional(Input.Get(input, "category"), "category", 100) ?? "General";
                var unit = Input.Optional(Input.Get(input, "unit"), "unit", 32) ?? "pcs";
                var reorderThreshold = Input.WholeNumber(Input.Get(input, "reorderThreshold"), "reorderThreshold", 0, OperationsRules.MaxInt32);
                var supplier = Input.Optional(Input.Get(input, "supplier"), "supplier") ?? string.Empty;
                var unitCostMinor = Input.WholeNumber(Input.Get(input, "unitCostMinor"), "unitCostMinor");
                await store.InsertItemAsync(
                    new NewInventoryItem(id, branch.Id, name, category, unit, reorderThreshold, supplier, unitCostMinor, branch.Currency, clock.GetCurrentInstant()),
                    ct).ConfigureAwait(false);
                await audit.WriteAsync("inventory.created", "inventory_item", id, cancellationToken: ct).ConfigureAwait(false);
                return new InventoryItemCreated(id, name, 0, "out", 1);
            },
            cancellationToken).ConfigureAwait(false);
    }
}
