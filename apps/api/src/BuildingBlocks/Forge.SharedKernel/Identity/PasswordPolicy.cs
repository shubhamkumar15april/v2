using Forge.SharedKernel.Problems;

namespace Forge.SharedKernel.Identity;

/// <summary>Password rules from <c>validatePassword()</c> in identity/credentials.ts.</summary>
public static class PasswordPolicy
{
    public const int MinimumLength = 12;
    public const int MaximumLength = 256;

    private static readonly HashSet<string> Breached = new(StringComparer.Ordinal)
    {
        "123456789012", "password1234", "password12345", "qwertyuiop12", "letmein12345",
        "admin1234567", "welcome12345", "forgefitness1", "changeme1234", "iloveyou1234",
    };

    /// <summary>Returns the password unchanged when valid; otherwise throws a 422 <see cref="ForgeProblemException"/>.</summary>
    public static string Validate(string? raw)
    {
        if (raw is null || raw.Length < MinimumLength || raw.Length > MaximumLength || raw.Contains('\0', StringComparison.Ordinal))
        {
            throw Problem.Invalid("Password must be between 12 and 256 characters.");
        }

        if (Breached.Contains(raw.ToLowerInvariant()))
        {
            throw Problem.Invalid("Password appears in known breached-password lists. Choose a unique password.");
        }

        return raw;
    }
}
