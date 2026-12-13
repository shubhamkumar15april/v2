namespace Forge.Application.Abstractions;

/// <summary>Result of checking a password against a stored hash.</summary>
public enum PasswordVerification
{
    /// <summary>Wrong password, or an unknown/malformed/unsafe stored hash.</summary>
    Failed,

    /// <summary>Correct password; the stored hash uses the current algorithm and parameters.</summary>
    Success,

    /// <summary>Correct password, but the hash is legacy (bcrypt from Supabase) or weaker than current: store a fresh hash.</summary>
    SuccessRehashNeeded,
}

/// <summary>Password hashing for Forge-native sign-in (Argon2id, with transparent upgrade of migrated hashes).</summary>
public interface IPasswordHasher
{
    /// <summary>Hashes a password with the current algorithm and parameters (PHC string).</summary>
    string Hash(string password);

    /// <summary>Verifies a password against a stored hash in constant time for the stored hash's parameters.</summary>
    PasswordVerification Verify(string password, string storedHash);

    /// <summary>
    /// Burns the same CPU/memory as a real verification. Call it when the account does not exist so response times
    /// do not reveal which emails are registered.
    /// </summary>
    void VerifyAgainstDummy(string password);
}
