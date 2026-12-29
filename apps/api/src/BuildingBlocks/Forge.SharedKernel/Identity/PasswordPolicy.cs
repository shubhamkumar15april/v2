using Forge.SharedKernel.Problems;

namespace Forge.SharedKernel.Identity;

/// <summary>Password rules from <c>validatePassword()</c> in identity/credentials.ts.</summary>
public static class PasswordPolicy
{
    public const int MinimumLength = 12;
    public const int MaximumLength = 256;

    /// <summary>
    /// Returns the password unchanged when valid; otherwise throws a 422 <see cref="ForgeProblemException"/>.
    /// <paramref name="about"/> is what is known of the person: email address, name, gym.
    /// </summary>
    public static string Validate(string? raw, params IReadOnlyList<string> about)
    {
        if (raw is null || raw.Length < MinimumLength || raw.Length > MaximumLength || raw.Contains('\0', StringComparison.Ordinal))
        {
            throw Problem.Invalid("Password must be between 12 and 256 characters.");
        }

        return PasswordStrength.EasyToGuess(raw, about)
            ? throw Problem.Invalid("This password is easy to guess. Avoid common words, number rows and your own name.")
            : raw;
    }
}
