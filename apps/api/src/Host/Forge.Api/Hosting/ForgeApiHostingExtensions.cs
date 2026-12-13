using System.Net;
using Forge.Api.Auth;
using Forge.Api.Legacy;
using Forge.Api.Modules;
using Forge.Api.Pipeline;
using Forge.Api.Problems;
using Forge.Application;
using Forge.Infrastructure;
using Forge.Infrastructure.Jobs;
using Forge.Infrastructure.Options;
using Forge.Modularity;
using Forge.SharedKernel.Problems;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.HttpOverrides;
using Npgsql;
using OpenTelemetry;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Serilog;

namespace Forge.Api.Hosting;

public static class ForgeApiHostingExtensions
{
    /// <summary>Registers every service the API host needs.</summary>
    public static WebApplicationBuilder AddForgeApi(this WebApplicationBuilder builder)
    {
        ArgumentNullException.ThrowIfNull(builder);
        var configuration = builder.Configuration;

        // Defense in depth behind nginx (client_max_body_size 6m): CSV import 5 MiB + multipart overhead.
        builder.WebHost.ConfigureKestrel(kestrel =>
        {
            kestrel.AddServerHeader = false;
            kestrel.Limits.MaxRequestBodySize = (5 * 1024 * 1024) + 65_536;
        });

        builder.Services.AddSerilog((services, logger) => logger
            .ReadFrom.Configuration(builder.Configuration)
            .ReadFrom.Services(services)
            .Enrich.FromLogContext()
            .Enrich.WithProperty("Service", "forge-api"));

        builder.Services.AddForgeApplication();
        builder.Services.AddModuleServices();
        builder.Services.AddForgeInfrastructure(configuration);
        builder.Services.AddProblemDetails();
        builder.Services.AddSingleton<ForgeExceptionHandler>();
        builder.Services.AddExceptionHandler<ForgeExceptionHandler>();
        builder.Services.AddAuthorization(Policies.Register);
        builder.Services.AddSingleton<IAuthorizationMiddlewareResultHandler, ProblemAuthorizationResultHandler>();
        builder.Services.AddLegacyBffProxy(configuration);

        var http = configuration.GetSection($"{ForgeOptions.SectionName}:Http").Get<HttpOptions>() ?? new HttpOptions();
        builder.Services.Configure<ForwardedHeadersOptions>(options =>
        {
            options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto | ForwardedHeaders.XForwardedHost;
            options.ForwardLimit = 1;
            options.KnownIPNetworks.Clear();
            options.KnownProxies.Clear();
            foreach (var proxy in http.KnownProxies)
            {
                options.KnownProxies.Add(IPAddress.Parse(proxy));
            }

            foreach (var network in http.KnownNetworks)
            {
                options.KnownIPNetworks.Add(System.Net.IPNetwork.Parse(network));
            }
        });

        // No Hangfire client here yet: add `AddHangfire(c => c.UseForgeStorage(..., prepareSchema: false))` together with
        // the first module that enqueues background work (ArchitectureAudit §2: no foundation without a caller).

        builder.Services.AddOpenApi("v1", options =>
        {
            options.CreateSchemaReferenceId = ContractSchemaNames.For;
            options.AddDocumentTransformer((document, _, _) =>
            {
                document.Info.Title = "Forge API";
                document.Info.Version = "v1";
                document.Info.Description = "Forge gym management API (.NET). Contract source of truth: packages/api-contract/openapi.json.";
                return Task.CompletedTask;
            });
        });

        builder.Services.AddHealthChecks().AddCheck<DatabaseReadinessCheck>("database", tags: ["ready"]);

        var otel = builder.Services.AddOpenTelemetry()
            .ConfigureResource(r => r.AddService("forge-api"))
            .WithTracing(t => t.AddAspNetCoreInstrumentation().AddHttpClientInstrumentation().AddNpgsql())
            .WithMetrics(m => m.AddAspNetCoreInstrumentation().AddHttpClientInstrumentation());
        if (!string.IsNullOrWhiteSpace(configuration["OTEL_EXPORTER_OTLP_ENDPOINT"]))
        {
            otel.UseOtlpExporter();
        }

        return builder;
    }

    /// <summary>Builds the middleware pipeline and maps endpoints (order mirrors dispatch.ts).</summary>
    public static WebApplication UseForgeApi(this WebApplication app)
    {
        ArgumentNullException.ThrowIfNull(app);
        var trustProxy = app.Configuration.GetValue<bool>($"{ForgeOptions.SectionName}:Http:TrustProxy");
        if (trustProxy)
        {
            var http = app.Configuration.GetSection($"{ForgeOptions.SectionName}:Http").Get<HttpOptions>() ?? new HttpOptions();
            if (http.KnownProxies.Count == 0 && http.KnownNetworks.Count == 0)
            {
                app.Logger.LogWarning("Forge:Http:TrustProxy is on without KnownProxies/KnownNetworks: X-Forwarded-* is accepted from any source. Do not expose the API port directly.");
            }

            app.UseForwardedHeaders();
        }

        app.UseMiddleware<CorrelationMiddleware>();
        app.UseSerilogRequestLogging(options =>
        {
            options.MessageTemplate = "HTTP {RequestMethod} {RequestPath} responded {StatusCode} in {Elapsed:0.0} ms";
            options.EnrichDiagnosticContext = (diagnostics, http) =>
                diagnostics.Set("Route", (http.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText);
        });
        app.UseExceptionHandler();
        app.UseMiddleware<RequestGuardMiddleware>();
        app.UseRouting();
        app.UseMiddleware<ForgeEndpointPipelineMiddleware>();
        app.UseAuthorization();

        var enabled = app.MapEnabledModules(app.Configuration);
        app.Logger.LogInformation("Forge modules served by .NET: {Modules}", enabled.Count == 0 ? "(none)" : string.Join(", ", enabled));

        app.MapOpenApi("/openapi/{documentName}.json");
        if (app.Environment.IsDevelopment() || app.Configuration.GetValue<bool>("Forge:Api:EnableSwaggerUi"))
        {
            app.UseSwaggerUI(options =>
            {
                options.SwaggerEndpoint("/openapi/v1.json", "Forge API v1");
                options.RoutePrefix = "swagger";
            });
        }

        app.MapHealthChecks("/healthz", new() { Predicate = _ => false });
        app.MapHealthChecks("/readyz", new() { Predicate = check => check.Tags.Contains("ready") });

        if (LegacyBffProxy.IsConfigured(app.Configuration))
        {
            app.MapLegacyBff(app.Configuration);
        }
        else
        {
            app.MapFallback($"{ApiPaths.Prefix}/{{**path}}", context =>
                ProblemResponses.WriteAsync(context, new ForgeProblemException(404, ProblemCodes.NotFound, "API operation could not be found.")));
        }

        return app;
    }

}
