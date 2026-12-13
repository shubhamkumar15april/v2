using System.Security.Cryptography;
using System.Text;
using Forge.Infrastructure.Crypto;

namespace Forge.Infrastructure.Security.Passwords;

/// <summary>
/// Port of <c>providerPassword()</c> (identity/credentials.ts). bcrypt only reads 72 bytes, so the BFF sends
/// passwords longer than 72 UTF-8 bytes (or starting with the prefix) to Supabase as
/// <c>"forge-h:" + base64url(sha384(password))</c>, which is exactly 72 bytes. Hashes migrated from Supabase can only
/// be verified by applying the same transformation.
/// </summary>
public static class ProviderPassword
{
    public const string Prefix = "forge-h:";
    private const int BcryptInputLimit = 72;

    public static string Encode(string password)
    {
        ArgumentNullException.ThrowIfNull(password);
        if (Encoding.UTF8.GetByteCount(password) <= BcryptInputLimit && !password.StartsWith(Prefix, StringComparison.Ordinal))
        {
            return password;
        }

        return Prefix + Base64Url.Encode(SHA384.HashData(Encoding.UTF8.GetBytes(password)));
    }
}
