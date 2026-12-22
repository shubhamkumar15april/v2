using Forge.Modularity;
using Forge.Modules.CsvImport.Application.Previews;
using Forge.Modules.CsvImport.Endpoints;
using Forge.Modules.CsvImport.Infrastructure;

namespace Forge.Modules.CsvImport;

/// <summary>
/// CSV member import moved out of PL/pgSQL (ADR 0004): <c>import_country_code</c>, <c>create_import_preview</c> and
/// <c>apply_import_preview</c>. HTTP operations (imports.ts and the forge-csv-preview edge function) are not ported yet.
/// </summary>
public sealed class CsvImportModule : IForgeModule
{
    public string Name => "Imports";

    public void AddServices(IServiceCollection services)
    {
        services.AddScoped<IImportStore, ImportStore>();
        services.AddScoped<ImportCountryCode>();
        services.AddScoped<CreateImportPreview>();
        services.AddScoped<ApplyImportPreview>();
        services.AddScoped<PreviewMemberImport>();
        services.AddScoped<ApplyMemberImport>();
    }

    public void MapEndpoints(RouteGroupBuilder api) => ImportEndpoints.Map(api);
}
