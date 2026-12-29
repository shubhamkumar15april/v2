using Forge.Application.Abstractions;
using Forge.Modularity;
using Forge.Modules.Operations.Application.Announcements;
using Forge.Modules.Operations.Application.Assets;
using Forge.Modules.Operations.Application.Complaints;
using Forge.Modules.Operations.Application.Expenses;
using Forge.Modules.Operations.Application.Inventory;
using Forge.Modules.Operations.Application.Maintenance;
using Forge.Modules.Operations.Endpoints;
using Forge.Modules.Operations.Infrastructure;

namespace Forge.Modules.Operations;

/// <summary>
/// Port of apps/web/src/server/features/operations.ts (announcements, expenses, inventory, assets and maintenance),
/// complaints.ts and the sale price of backoffice.ts (18 operations). Enabled by <c>Forge:Migration:Modules:Operations</c>.
/// </summary>
public sealed class OperationsModule : IForgeModule
{
    public string Name => "Operations";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IAnnouncementStore, AnnouncementStore>();
        services.AddScoped<ListAnnouncements>();
        services.AddScoped<CreateAnnouncement>();

        services.AddScoped<IExpenseStore, ExpenseStore>();
        services.AddScoped<ListExpenses>();
        services.AddScoped<CreateExpense>();
        services.AddScoped<IApprovedAction>(sp => sp.GetRequiredService<CreateExpense>());
        services.AddScoped<ReverseExpense>();

        services.AddScoped<IInventoryStore, InventoryStore>();
        services.AddScoped<ListInventory>();
        services.AddScoped<CreateInventoryItem>();
        services.AddScoped<RecordInventoryMovement>();
        services.AddScoped<SetSalePrice>();

        services.AddScoped<IAssetStore, AssetStore>();
        services.AddScoped<ListAssets>();
        services.AddScoped<CreateAsset>();
        services.AddScoped<UpdateAsset>();

        services.AddScoped<IComplaintStore, ComplaintStore>();
        services.AddScoped<ComplaintDesk>();

        services.AddScoped<IMaintenanceStore, MaintenanceStore>();
        services.AddScoped<ListMaintenanceTasks>();
        services.AddScoped<CreateMaintenanceTask>();
        services.AddScoped<UpdateMaintenanceTask>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        AnnouncementEndpoints.Map(api);
        OperationsEndpoints.Map(api);
    }
}
