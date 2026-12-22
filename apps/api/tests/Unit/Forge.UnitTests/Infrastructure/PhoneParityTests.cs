using System.Text.Json;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.UnitTests.Infrastructure;

/// <summary>
/// <see cref="PhoneInput.Normalize"/> against the <c>phones</c> vectors produced by the real TypeScript
/// <c>normalizePhone()</c> (libphonenumber-js, full metadata) for many inputs and default calling codes.
/// </summary>
public sealed class PhoneParityTests
{
    [Fact]
    public void Every_phone_vector_matches_the_bff()
    {
        var failures = new List<string>();
        var vectors = ParityVectors.Get("phones").EnumerateArray().ToArray();
        foreach (var vector in vectors)
        {
            var code = vector.GetProperty("code").GetString()!;
            var raw = vector.GetProperty("raw").GetString()!;
            var expected = vector.TryGetProperty("result", out var result) ? result.GetString() : "error: " + vector.GetProperty("error").GetString();
            string? actual;
            try
            {
                actual = PhoneInput.Normalize(JsonSerializer.SerializeToElement(raw), code);
            }
            catch (ForgeProblemException problem)
            {
                actual = "error: " + problem.Message;
            }

            if (actual != expected)
            {
                failures.Add($"[{code}] \"{raw}\": expected {expected}, got {actual}");
            }
        }

        vectors.Length.Should().BeGreaterThan(500);
        failures.Should().BeEmpty();
    }

    [Fact]
    public void Absent_or_empty_phone_is_null()
    {
        PhoneInput.Normalize(null, "+91").Should().BeNull();
        PhoneInput.Normalize(JsonSerializer.SerializeToElement(""), "+91").Should().BeNull();
        PhoneInput.Normalize(JsonSerializer.SerializeToElement<string?>(null), "+91").Should().BeNull();
    }
}
