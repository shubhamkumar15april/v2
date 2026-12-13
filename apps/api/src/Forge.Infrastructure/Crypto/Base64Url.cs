namespace Forge.Infrastructure.Crypto;

/// <summary>Unpadded base64url, identical to Node's <c>Buffer.toString("base64url")</c>.</summary>
public static class Base64Url
{
    public static string Encode(ReadOnlySpan<byte> bytes) => System.Buffers.Text.Base64Url.EncodeToString(bytes);

    /// <summary>Decodes unpadded or padded base64url; throws <see cref="FormatException"/> on invalid input.</summary>
    public static byte[] Decode(string value)
    {
        ArgumentNullException.ThrowIfNull(value);
        var trimmed = value.TrimEnd('=');
        if (!System.Buffers.Text.Base64Url.IsValid(trimmed))
        {
            throw new FormatException("Invalid base64url value.");
        }

        return System.Buffers.Text.Base64Url.DecodeFromChars(trimmed);
    }

    public static bool TryDecode(string? value, out byte[] bytes)
    {
        bytes = [];
        if (value is null)
        {
            return false;
        }

        try
        {
            bytes = Decode(value);
            return true;
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
