using System.Security.Cryptography;
using System.Text;
using System.Xml.Linq;
using Microsoft.AspNetCore.DataProtection.XmlEncryption;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.Infrastructure.Crypto;

/// <summary>
/// Encrypts Data Protection key XML at rest (<c>forge.data_protection_keys</c>) with AES-256-GCM under a key derived
/// from <c>FORGE_APP_SECRET</c>, so a database dump or backup alone does not expose the key ring.
/// </summary>
public sealed class AppSecretXmlEncryptor(AppSecret secret) : IXmlEncryptor
{
    internal const string ElementName = "forgeEncryptedKey";
    internal const string Version = "v1";

    public EncryptedXmlInfo Encrypt(XElement plaintextElement)
    {
        ArgumentNullException.ThrowIfNull(plaintextElement);
        var key = DeriveKey(secret);
        var plain = Encoding.UTF8.GetBytes(plaintextElement.ToString(SaveOptions.DisableFormatting));
        var nonce = RandomNumberGenerator.GetBytes(12);
        var cipher = new byte[plain.Length];
        var tag = new byte[16];
        using (var aes = new AesGcm(key, 16))
        {
            aes.Encrypt(nonce, plain, cipher, tag, Encoding.UTF8.GetBytes(ElementName + Version));
        }

        var element = new XElement(ElementName, new XAttribute("version", Version), Base64Url.Encode([.. nonce, .. tag, .. cipher]));
        return new EncryptedXmlInfo(element, typeof(AppSecretXmlDecryptor));
    }

    internal static byte[] DeriveKey(AppSecret secret) =>
        HMACSHA256.HashData(secret.Key, "forge:data-protection:key-ring:v1"u8);
}

/// <summary>Decrypts key XML written by <see cref="AppSecretXmlEncryptor"/>. Instantiated by Data Protection.</summary>
public sealed class AppSecretXmlDecryptor(IServiceProvider services) : IXmlDecryptor
{
    public XElement Decrypt(XElement encryptedElement)
    {
        ArgumentNullException.ThrowIfNull(encryptedElement);
        if (encryptedElement.Name != AppSecretXmlEncryptor.ElementName
            || (string?)encryptedElement.Attribute("version") != AppSecretXmlEncryptor.Version)
        {
            throw new CryptographicException("Unsupported Forge key-ring encryption envelope.");
        }

        var bytes = Base64Url.Decode(encryptedElement.Value);
        var plain = new byte[bytes.Length - 28];
        using (var aes = new AesGcm(AppSecretXmlEncryptor.DeriveKey(services.GetRequiredService<AppSecret>()), 16))
        {
            aes.Decrypt(bytes.AsSpan(0, 12), bytes.AsSpan(28), bytes.AsSpan(12, 16), plain,
                Encoding.UTF8.GetBytes(AppSecretXmlEncryptor.ElementName + AppSecretXmlEncryptor.Version));
        }

        return XElement.Parse(Encoding.UTF8.GetString(plain));
    }
}
