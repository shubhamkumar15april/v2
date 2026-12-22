using Forge.Modularity;
using Forge.Modules.Privacy.Application.Exports;
using Forge.Modules.Privacy.Application.Retention;
using Forge.Modules.Privacy.Endpoints;
using Forge.Modules.Privacy.Infrastructure;

namespace Forge.Modules.Privacy;

/// <summary>Retention candidates, legal holds, assessment wipes and member privacy exports (privacy.ts).</summary>
public sealed class PrivacyModule : IForgeModule
{
    public string Name => "Privacy";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IRetentionStore, RetentionStore>();
        services.AddScoped<RetentionCandidates>();
        services.AddScoped<PrivacyStore>();
        services.AddScoped<IPrivacyStore>(sp => sp.GetRequiredService<PrivacyStore>());
        services.AddScoped<IPrivacyExportStore>(sp => sp.GetRequiredService<PrivacyStore>());
        services.AddScoped<ListRetentionDue>();
        services.AddScoped<CreateLegalHold>();
        services.AddScoped<ConfirmRetentionDelete>();
        services.AddScoped<CreatePrivacyExport>();
        services.AddScoped<DownloadPrivacyExport>();
    }

    public void MapEndpoints(RouteGroupBuilder api) => PrivacyEndpoints.Map(api);
}
