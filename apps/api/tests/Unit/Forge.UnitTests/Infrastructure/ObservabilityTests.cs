using System.Diagnostics.Metrics;
using Forge.Infrastructure.Observability;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;

namespace Forge.UnitTests.Infrastructure;

public sealed class ObservabilityTests
{
    private static IConfiguration Config(params (string Key, string? Value)[] values) =>
        new ConfigurationBuilder().AddInMemoryCollection(values.Select(v => new KeyValuePair<string, string?>(v.Key, v.Value))).Build();

    [Theory]
    [InlineData(null, ObservabilityExtensions.DefaultTraceSampleRatio)]
    [InlineData("0.05", 0.05)]
    [InlineData("1", 1.0)]
    [InlineData("0", 0.0)]
    [InlineData("1.5", ObservabilityExtensions.DefaultTraceSampleRatio)]
    [InlineData("-0.1", ObservabilityExtensions.DefaultTraceSampleRatio)]
    [InlineData("abc", ObservabilityExtensions.DefaultTraceSampleRatio)]
    public void Trace_sample_ratio_is_bounded_and_defaults_safely(string? raw, double expected) =>
        ObservabilityExtensions.TraceSampleRatio(Config(("Forge:Observability:TraceSampleRatio", raw))).Should().Be(expected);

    [Fact]
    public void Data_leaves_the_process_only_when_an_otlp_endpoint_is_configured()
    {
        ObservabilityExtensions.IsExportConfigured(Config()).Should().BeFalse();
        ObservabilityExtensions.IsExportConfigured(Config(("OTEL_EXPORTER_OTLP_ENDPOINT", " "))).Should().BeFalse();
        ObservabilityExtensions.IsExportConfigured(Config(("OTEL_EXPORTER_OTLP_ENDPOINT", "https://otlp-gateway.example/otlp"))).Should().BeTrue();
    }

    [Theory]
    [InlineData("/healthz", true)]
    [InlineData("/readyz", true)]
    [InlineData("/api/v1/health", true)]
    [InlineData("/api/v1/members", false)]
    [InlineData("/healthzz", false)]
    public void Health_probes_are_not_traced(string path, bool probe) =>
        ObservabilityExtensions.IsHealthProbe(new PathString(path)).Should().Be(probe);

    [Fact]
    public void Job_runs_emit_counter_duration_and_last_success()
    {
        var counted = new List<(long Value, string? Job, string? Outcome)>();
        var durations = new List<double>();
        var lastSuccess = new List<long>();
        using var listener = new MeterListener();
        listener.InstrumentPublished = (instrument, l) =>
        {
            if (instrument.Meter.Name == ForgeTelemetry.MeterName)
            {
                l.EnableMeasurementEvents(instrument);
            }
        };
        listener.SetMeasurementEventCallback<long>((instrument, value, tags, _) =>
        {
            var job = Tag(tags, ForgeTelemetry.JobLabel);
            if (job != "test-job")
            {
                return;
            }

            if (instrument.Name == "forge.job.runs")
            {
                counted.Add((value, job, Tag(tags, "outcome")));
            }
            else if (instrument.Name == "forge.job.last_success_unixtime")
            {
                lastSuccess.Add(value);
            }
        });
        listener.SetMeasurementEventCallback<double>((instrument, value, tags, _) =>
        {
            if (instrument.Name == "forge.job.duration" && Tag(tags, ForgeTelemetry.JobLabel) == "test-job")
            {
                durations.Add(value);
            }
        });
        listener.Start();

        var finished = new DateTimeOffset(2026, 12, 14, 8, 0, 0, TimeSpan.Zero);
        ForgeTelemetry.RecordJob("test-job", "failed", TimeSpan.FromSeconds(2), finished.AddMinutes(-15));
        ForgeTelemetry.RecordJob("test-job", "success", TimeSpan.FromMilliseconds(1500), finished);
        listener.RecordObservableInstruments();

        counted.Should().BeEquivalentTo([(1L, "test-job", "failed"), (1L, "test-job", "success")]);
        durations.Should().BeEquivalentTo([2.0, 1.5]);
        lastSuccess.Should().ContainSingle().Which.Should().Be(finished.ToUnixTimeSeconds(), "only successful runs advance the staleness gauge");
    }

    private static string? Tag(ReadOnlySpan<KeyValuePair<string, object?>> tags, string key)
    {
        foreach (var tag in tags)
        {
            if (tag.Key == key)
            {
                return tag.Value as string;
            }
        }

        return null;
    }
}
