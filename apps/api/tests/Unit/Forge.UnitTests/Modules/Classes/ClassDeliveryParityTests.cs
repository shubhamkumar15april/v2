using System.Text.Json;
using Forge.Modules.Classes.Application.Classes;
using Forge.SharedKernel.Problems;

namespace Forge.UnitTests.Modules.Classes;

/// <summary>
/// <see cref="ClassDelivery.Read"/> against the <c>meetingUrls</c> vectors produced by the real <c>delivery()</c> in
/// classes.ts, which validates and normalizes meeting links with JavaScript's WHATWG <c>URL</c> parser.
/// </summary>
public sealed class ClassDeliveryParityTests
{
    [Fact]
    public void Every_meeting_url_vector_matches_the_bff()
    {
        var failures = new List<string>();
        var vectors = ParityVectors.Get("meetingUrls").EnumerateArray().ToArray();
        foreach (var vector in vectors)
        {
            var mode = vector.GetProperty("mode").GetString()!;
            var url = vector.GetProperty("url");
            var expected = vector.TryGetProperty("result", out var result)
                ? $"{result.GetProperty("deliveryMode").GetString()}|{result.GetProperty("meetingUrl")}|{result.GetProperty("location").GetString()}"
                : "error: " + vector.GetProperty("error").GetString();
            string actual;
            try
            {
                var options = ClassDelivery.Read(
                    JsonSerializer.SerializeToElement(mode), url.Clone(), JsonSerializer.SerializeToElement("Studio 1"));
                actual = $"{options.DeliveryMode}|{(options.MeetingUrl is null ? string.Empty : options.MeetingUrl)}|{options.Location}";
            }
            catch (ForgeProblemException problem)
            {
                actual = "error: " + problem.Message;
            }

            if (actual != expected)
            {
                failures.Add($"[{mode}] {url.GetRawText()}: expected {expected}, got {actual}");
            }
        }

        vectors.Length.Should().BeGreaterThan(150);
        failures.Should().BeEmpty();
    }
}
