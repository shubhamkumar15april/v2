using System.Globalization;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using OpenTelemetry;
using OpenTelemetry.Logs;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

namespace Forge.Infrastructure.Observability;

/// <summary>
/// One OpenTelemetry setup for every host (ADR 0008). Data leaves the process only when
/// <c>OTEL_EXPORTER_OTLP_ENDPOINT</c> is set (Grafana Cloud's OTLP gateway in production; see
/// infra/observability/README.md). Request bodies are never recorded; health probes are not traced.
/// </summary>
public static class ObservabilityExtensions
{
    /// <summary>Fraction of root traces kept (child spans follow their parent). Keeps usage inside the free tier.</summary>
    public const double DefaultTraceSampleRatio = 0.2;

    public static OpenTelemetryBuilder AddForgeObservability(this IServiceCollection services, IConfiguration configuration, string serviceName)
    {
        ArgumentNullException.ThrowIfNull(services);
        ArgumentNullException.ThrowIfNull(configuration);
        ArgumentException.ThrowIfNullOrWhiteSpace(serviceName);

        var ratio = TraceSampleRatio(configuration);
        var environment = configuration["Forge:Observability:Environment"] ?? configuration["ASPNETCORE_ENVIRONMENT"] ?? "Production";

        var otel = services.AddOpenTelemetry()
            .ConfigureResource(r => r
                .AddService(serviceName, serviceNamespace: "forge", serviceVersion: typeof(ObservabilityExtensions).Assembly.GetName().Version?.ToString())
                .AddAttributes([new KeyValuePair<string, object>("deployment.environment.name", environment)]))
            .WithTracing(t => t
                .SetSampler(new ParentBasedSampler(new TraceIdRatioBasedSampler(ratio)))
                .AddAspNetCoreInstrumentation(o =>
                {
                    o.Filter = context => !IsHealthProbe(context.Request.Path);

                    // Secret path tokens never reach traces (see SensitivePaths).
                    o.EnrichWithHttpRequest = (activity, request) =>
                    {
                        var redacted = SensitivePaths.Redact(request.Path);
                        if (!string.Equals(redacted, request.Path.Value, StringComparison.Ordinal))
                        {
                            activity.SetTag("url.path", redacted);
                        }
                    };
                })
                .AddHttpClientInstrumentation()
                .AddNpgsql())
            .WithMetrics(m => m
                .AddAspNetCoreInstrumentation()
                .AddHttpClientInstrumentation()
                .AddMeter("Npgsql")
                .AddMeter(ForgeTelemetry.MeterName))
            .WithLogging(configureBuilder: null, configureOptions: o =>
            {
                o.IncludeFormattedMessage = true;
                o.IncludeScopes = true;
            });

        if (IsExportConfigured(configuration))
        {
            otel.UseOtlpExporter();
        }

        return otel;
    }

    /// <summary>True when an OTLP endpoint is configured (standard OpenTelemetry environment variable).</summary>
    public static bool IsExportConfigured(IConfiguration configuration) =>
        !string.IsNullOrWhiteSpace(configuration["OTEL_EXPORTER_OTLP_ENDPOINT"]);

    /// <summary>Reads <c>Forge:Observability:TraceSampleRatio</c> (0–1); invalid or missing values use the default.</summary>
    public static double TraceSampleRatio(IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        var raw = configuration["Forge:Observability:TraceSampleRatio"];
        return double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var value) && value is >= 0 and <= 1
            ? value
            : DefaultTraceSampleRatio;
    }

    public static bool IsHealthProbe(PathString path) =>
        path.StartsWithSegments("/healthz", StringComparison.OrdinalIgnoreCase)
        || path.StartsWithSegments("/readyz", StringComparison.OrdinalIgnoreCase)
        || path.StartsWithSegments("/api/v1/health", StringComparison.OrdinalIgnoreCase);
}
