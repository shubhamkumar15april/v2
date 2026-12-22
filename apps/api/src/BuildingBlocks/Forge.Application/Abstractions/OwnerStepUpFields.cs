using System.Text.Json;

namespace Forge.Application.Abstractions;

/// <summary><c>withoutStepUpSecrets()</c> (identity/mfa.ts): step-up credentials never take part in idempotency fingerprints.</summary>
public static class OwnerStepUpFields
{
    private static readonly HashSet<string> Names = new(StringComparer.Ordinal) { "currentPassword", "totpCode", "mfaCode", "recoveryCode" };

    public static JsonElement Without(JsonElement input)
    {
        if (input.ValueKind != JsonValueKind.Object || !input.EnumerateObject().Any(p => Names.Contains(p.Name)))
        {
            return input;
        }

        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            foreach (var property in input.EnumerateObject().Where(p => !Names.Contains(p.Name)))
            {
                property.WriteTo(writer);
            }

            writer.WriteEndObject();
        }

        using var document = JsonDocument.Parse(stream.ToArray());
        return document.RootElement.Clone();
    }
}
