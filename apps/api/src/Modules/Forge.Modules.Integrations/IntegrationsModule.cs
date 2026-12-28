using Forge.Application.Abstractions;
using Forge.Application.Jobs;
using Forge.Modularity;
using Forge.Modules.Integrations.Application;
using Forge.Modules.Integrations.Endpoints;
using Forge.Modules.Integrations.Infrastructure;

namespace Forge.Modules.Integrations;

/// <summary>
/// Port of apps/web/src/server/features/integrations.ts and online-payments.ts: provider connectors, messaging consent,
/// reminders, online payments and payment webhooks (7 operations). Enabled by <c>Forge:Migration:Modules:Integrations</c>.
/// </summary>
public sealed class IntegrationsModule : IForgeModule
{
    public string Name => "Integrations";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IIntegrationStore, IntegrationStore>();
        services.AddScoped<Providers>();
        services.AddScoped<MessagingConsents>();
        services.AddScoped<Reminders>();
        services.AddScoped<ReminderDispatcher>();
        services.AddScoped<ReminderDispatchTask>();
        services.AddScoped<IRecurringTask>(sp => sp.GetRequiredService<ReminderDispatchTask>());
        services.AddScoped<IOnlinePaymentStore, OnlinePaymentStore>();
        services.AddScoped<IPaymentKeys, PaymentKeys>();
        services.AddScoped<CaptureSettlement>();
        services.AddScoped<OnlinePayments>();
        services.AddScoped<IOnlinePaymentCloser>(sp => sp.GetRequiredService<OnlinePayments>());
        services.AddScoped<OpenPaymentsTask>();
        services.AddScoped<IRecurringTask>(sp => sp.GetRequiredService<OpenPaymentsTask>());
        services.AddScoped<PaymentWebhooks>();
    }

    public void MapEndpoints(RouteGroupBuilder api)
    {
        ArgumentNullException.ThrowIfNull(api);
        IntegrationEndpoints.Map(api);
    }
}
