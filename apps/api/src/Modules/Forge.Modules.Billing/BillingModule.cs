using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Forge.Modularity;
using Forge.Modules.Billing.Application.CashDesk;
using Forge.Modules.Billing.Application.Invoices;
using Forge.Modules.Billing.Application.Ledger;
using Forge.Modules.Billing.Application.Reconciliation;
using Forge.Modules.Billing.Application.Reminders;
using Forge.Modules.Billing.Application.Sales;
using Forge.Modules.Billing.Endpoints;
using Forge.Modules.Billing.Infrastructure;

namespace Forge.Modules.Billing;

/// <summary>
/// Ledger reconciliation moved out of PL/pgSQL (ADR 0004): <c>reconcile_ledgers</c> and the per-branch reconciliation
/// part of <c>run_maintenance</c>, plus every billing.ts operation (invoices, payments, allocations and refunds), the cash
/// desk and counter sales of backoffice.ts, and the overdue reminder run of renewals.ts.
/// </summary>
public sealed class BillingModule : IForgeModule
{
    public string Name => "Billing";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IInvoiceStore, InvoiceStore>();
        services.AddScoped<IInvoiceRecorder, InvoiceRecorder>();
        services.AddScoped<ILedgerStore, LedgerStore>();
        services.AddScoped<Invoices>();
        services.AddScoped<IApprovedAction>(sp => sp.GetRequiredService<Invoices>());
        services.AddScoped<IPaymentRecorder, PaymentRecorder>();
        services.AddScoped<Payments>();
        services.AddScoped<IRefundRequestStore, RefundRequestStore>();
        services.AddScoped<RefundApprovals>();
        services.AddScoped<ProviderRefunds>();
        services.AddScoped<RefundDecisions>();
        services.AddScoped<IProviderRefundSettlement>(sp => sp.GetRequiredService<ProviderRefunds>());
        services.AddScoped<PendingRefundsTask>();
        services.AddScoped<IRecurringTask>(sp => sp.GetRequiredService<PendingRefundsTask>());
        services.AddScoped<ICashDeskStore, CashDeskStore>();
        services.AddScoped<CashDesks>();
        services.AddScoped<ICounterSaleStore, CounterSaleStore>();
        services.AddScoped<CounterSales>();
        services.AddScoped<IOverdueReminderStore, OverdueReminderStore>();
        services.AddScoped<OverdueReminders>();
        services.AddScoped<ILedgerReconciliationStore, LedgerReconciliationStore>();
        services.AddScoped<ReconcileLedgers>();
        services.AddScoped<IReconciliationIncidentStore, ReconciliationIncidentStore>();
        services.AddScoped<ReconciliationIncidents>();
        services.AddScoped<LedgerReconciliationTask>();
        services.AddScoped<IMaintenanceTask>(sp => sp.GetRequiredService<LedgerReconciliationTask>());
    }

    public void MapEndpoints(RouteGroupBuilder api) => BillingEndpoints.Map(api);
}
