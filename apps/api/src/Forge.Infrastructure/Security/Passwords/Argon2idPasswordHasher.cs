using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using Forge.Application.Abstractions;
using Konscious.Security.Cryptography;

namespace Forge.Infrastructure.Security.Passwords;

/// <summary>
/// Argon2id password hashing in the standard PHC string format
/// (<c>$argon2id$v=19$m=19456,t=2,p=1$&lt;salt&gt;$&lt;hash&gt;</c>, unpadded standard base64), interoperable with other
/// Argon2 implementations. Defaults follow OWASP (2024): 19 MiB memory, 2 iterations, parallelism 1.
/// Hashes migrated from Supabase Auth (bcrypt, <c>$2a$/$2b$/$2y$</c>) verify through <see cref="ProviderPassword"/>
/// and report <see cref="PasswordVerification.SuccessRehashNeeded"/>, so the caller upgrades them on first sign-in.
/// </summary>
public sealed class Argon2idPasswordHasher : IPasswordHasher
{
    public const int MemoryKiB = 19456;
    public const int Iterations = 2;
    public const int Parallelism = 1;
    private const int SaltBytes = 16;
    private const int HashBytes = 32;

    // Upper bounds for parameters read from storage: a tampered hash must not be able to exhaust memory or CPU.
    private const int MaxMemoryKiB = 262_144;
    private const int MaxIterations = 10;
    private const int MaxParallelism = 16;

    private static readonly Lazy<string> DummyHash = new(() => new Argon2idPasswordHasher().Hash(Convert.ToHexString(RandomNumberGenerator.GetBytes(16))));

    public string Hash(string password)
    {
        ArgumentNullException.ThrowIfNull(password);
        return HashWithSalt(password, RandomNumberGenerator.GetBytes(SaltBytes), MemoryKiB, Iterations, Parallelism);
    }

    public PasswordVerification Verify(string password, string storedHash)
    {
        ArgumentNullException.ThrowIfNull(password);
        if (string.IsNullOrEmpty(storedHash))
        {
            return PasswordVerification.Failed;
        }

        if (storedHash.StartsWith("$argon2id$", StringComparison.Ordinal))
        {
            return VerifyArgon2id(password, storedHash);
        }

        if (storedHash.StartsWith("$2a$", StringComparison.Ordinal) || storedHash.StartsWith("$2b$", StringComparison.Ordinal)
            || storedHash.StartsWith("$2y$", StringComparison.Ordinal))
        {
            return VerifySupabaseBcrypt(password, storedHash);
        }

        return PasswordVerification.Failed;
    }

    public void VerifyAgainstDummy(string password) => _ = Verify(password ?? string.Empty, DummyHash.Value);

    /// <summary>Deterministic form for interoperability tests.</summary>
    internal static string HashWithSalt(string password, byte[] salt, int memoryKiB, int iterations, int parallelism)
    {
        var hash = Compute(password, salt, memoryKiB, iterations, parallelism, HashBytes);
        return string.Create(
            CultureInfo.InvariantCulture,
            $"$argon2id$v=19$m={memoryKiB},t={iterations},p={parallelism}${Unpadded(salt)}${Unpadded(hash)}");
    }

    private static PasswordVerification VerifyArgon2id(string password, string stored)
    {
        // "", "argon2id", "v=19", "m=..,t=..,p=..", salt, hash
        var parts = stored.Split('$');
        if (parts.Length != 6 || parts[2] != "v=19" || !TryParseParameters(parts[3], out var m, out var t, out var p)
            || !TryDecode(parts[4], out var salt) || !TryDecode(parts[5], out var expected)
            || salt.Length < 8 || expected.Length is < 16 or > 64)
        {
            return PasswordVerification.Failed;
        }

        var actual = Compute(password, salt, m, t, p, expected.Length);
        if (!CryptographicOperations.FixedTimeEquals(actual, expected))
        {
            return PasswordVerification.Failed;
        }

        return m < MemoryKiB || t < Iterations || expected.Length < HashBytes || salt.Length < SaltBytes
            ? PasswordVerification.SuccessRehashNeeded
            : PasswordVerification.Success;
    }

    private static PasswordVerification VerifySupabaseBcrypt(string password, string stored)
    {
        try
        {
            return BCrypt.Net.BCrypt.Verify(ProviderPassword.Encode(password), stored)
                ? PasswordVerification.SuccessRehashNeeded
                : PasswordVerification.Failed;
        }
        catch (Exception ex) when (ex is BCrypt.Net.SaltParseException or ArgumentException)
        {
            return PasswordVerification.Failed;
        }
    }

    private static byte[] Compute(string password, byte[] salt, int memoryKiB, int iterations, int parallelism, int length)
    {
        using var argon2 = new Argon2id(Encoding.UTF8.GetBytes(password))
        {
            Salt = salt,
            MemorySize = memoryKiB,
            Iterations = iterations,
            DegreeOfParallelism = parallelism,
        };
        return argon2.GetBytes(length);
    }

    private static bool TryParseParameters(string text, out int memory, out int iterations, out int parallelism)
    {
        memory = iterations = parallelism = 0;
        foreach (var pair in text.Split(','))
        {
            var kv = pair.Split('=');
            if (kv.Length != 2 || !int.TryParse(kv[1], NumberStyles.None, CultureInfo.InvariantCulture, out var value))
            {
                return false;
            }

            switch (kv[0])
            {
                case "m": memory = value; break;
                case "t": iterations = value; break;
                case "p": parallelism = value; break;
                default: return false;
            }
        }

        return memory is >= 8 and <= MaxMemoryKiB && memory >= 8 * parallelism
            && iterations is >= 1 and <= MaxIterations && parallelism is >= 1 and <= MaxParallelism;
    }

    private static string Unpadded(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=');

    private static bool TryDecode(string text, out byte[] bytes)
    {
        bytes = [];
        var padded = text.PadRight(text.Length + ((4 - (text.Length % 4)) % 4), '=');
        try
        {
            bytes = Convert.FromBase64String(padded);
            return bytes.Length > 0;
        }
        catch (FormatException)
        {
            return false;
        }
    }
}
