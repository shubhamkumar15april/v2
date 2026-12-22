using System.Diagnostics;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Security.Passwords;
using Konscious.Security.Cryptography;

namespace Forge.UnitTests.Infrastructure;

/// <summary>
/// Argon2id hashing (SecurityArchitecture §4) and the transparent upgrade of bcrypt hashes migrated from Supabase.
/// Reference values come from the real TypeScript providerPassword() and Node's OpenSSL Argon2id (parity-vectors.json).
/// </summary>
public sealed class PasswordHasherTests
{
    private readonly Argon2idPasswordHasher _hasher = new();

    [Fact]
    public void Provider_password_matches_the_bff_rule()
    {
        foreach (var vector in ParityVectors.Get("providerPassword").EnumerateArray())
        {
            ProviderPassword.Encode(vector.GetProperty("input").GetString()!).Should().Be(vector.GetProperty("output").GetString(),
                $"{vector.GetProperty("bytes").GetInt32()}-byte input");
        }
    }

    [Fact]
    public void Argon2_library_reproduces_the_rfc9106_test_vector()
    {
        var v = ParityVectors.Get("argon2id.rfc9106");
        using var argon2 = new Argon2id(Convert.FromHexString(v.GetProperty("password").GetString()!))
        {
            Salt = Convert.FromHexString(v.GetProperty("salt").GetString()!),
            KnownSecret = Convert.FromHexString(v.GetProperty("secret").GetString()!),
            AssociatedData = Convert.FromHexString(v.GetProperty("associatedData").GetString()!),
            MemorySize = v.GetProperty("memory").GetInt32(),
            Iterations = v.GetProperty("passes").GetInt32(),
            DegreeOfParallelism = v.GetProperty("parallelism").GetInt32(),
        };
        Convert.ToHexStringLower(argon2.GetBytes(32)).Should().Be(v.GetProperty("tag").GetString());
    }

    [Fact]
    public void Hashes_are_byte_identical_to_node_and_verify_both_ways()
    {
        foreach (var vector in ParityVectors.Get("argon2id.phc").EnumerateArray())
        {
            var password = vector.GetProperty("password").GetString()!;
            var phc = vector.GetProperty("phc").GetString()!;
            var parts = phc.Split('$');
            var salt = Convert.FromBase64String(parts[4].PadRight(parts[4].Length + ((4 - (parts[4].Length % 4)) % 4), '='));
            var parameters = parts[3].Split(',').Select(p => int.Parse(p[2..], System.Globalization.CultureInfo.InvariantCulture)).ToArray();

            Argon2idPasswordHasher.HashWithSalt(password, salt, parameters[0], parameters[1], parameters[2]).Should().Be(phc);
            _hasher.Verify(password, phc).Should().NotBe(PasswordVerification.Failed);
            _hasher.Verify(password + "x", phc).Should().Be(PasswordVerification.Failed);
        }
    }

    [Fact]
    public void New_hashes_use_owasp_parameters_and_unique_salts()
    {
        var first = _hasher.Hash("correct horse battery staple");
        var second = _hasher.Hash("correct horse battery staple");

        first.Should().StartWith("$argon2id$v=19$m=19456,t=2,p=1$");
        second.Should().NotBe(first, "every hash has its own random salt");
        _hasher.Verify("correct horse battery staple", first).Should().Be(PasswordVerification.Success);
        _hasher.Verify("Correct horse battery staple", first).Should().Be(PasswordVerification.Failed);
    }

    [Fact]
    public void Weaker_argon2_parameters_verify_but_ask_for_a_rehash()
    {
        var legacy = ParityVectors.Get("argon2id.phc")[2];
        _hasher.Verify(legacy.GetProperty("password").GetString()!, legacy.GetProperty("phc").GetString()!)
            .Should().Be(PasswordVerification.SuccessRehashNeeded);
    }

    [Fact]
    public void Supabase_bcrypt_hashes_verify_and_are_upgraded()
    {
        // Published bcrypt test vector (OpenBSD/Openwall), the $2a$ format Supabase GoTrue produces.
        _hasher.Verify("U*U", "$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW").Should().Be(PasswordVerification.SuccessRehashNeeded);
        _hasher.Verify("U*V", "$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW").Should().Be(PasswordVerification.Failed);
    }

    [Fact]
    public void Long_passwords_migrated_from_supabase_verify_through_the_pre_hash()
    {
        var longPassword = "पासवर्ड-बहुत-लंबा-है-पासवर्ड-बहुत";
        // What the BFF stored in Supabase: bcrypt of providerPassword(password).
        var stored = BCrypt.Net.BCrypt.HashPassword(ProviderPassword.Encode(longPassword), 4);

        _hasher.Verify(longPassword, stored).Should().Be(PasswordVerification.SuccessRehashNeeded);
        _hasher.Verify(longPassword[..^1], stored).Should().Be(PasswordVerification.Failed, "a different long password has a different pre-hash");
    }

    [Theory]
    [InlineData("")]
    [InlineData("plaintext-password")]
    [InlineData("$argon2i$v=19$m=19456,t=2,p=1$AAECAwQFBgcICQoLDA0ODw$gYJZtjEAJqjg26xdLmknq8/bB7MiWPrE9hsYuA+SkIU")]
    [InlineData("$argon2id$v=16$m=19456,t=2,p=1$AAECAwQFBgcICQoLDA0ODw$gYJZtjEAJqjg26xdLmknq8/bB7MiWPrE9hsYuA+SkIU")]
    [InlineData("$argon2id$v=19$m=19456,t=2$AAECAwQFBgcICQoLDA0ODw$gYJZtjEAJqjg26xdLmknq8/bB7MiWPrE9hsYuA+SkIU")]
    [InlineData("$argon2id$v=19$m=19456,t=2,p=1$!!notbase64!!$gYJZtjEAJqjg26xdLmknq8/bB7MiWPrE9hsYuA+SkIU")]
    [InlineData("$2a$05$tooshort")]
    public void Malformed_or_unsupported_hashes_fail_closed(string stored) =>
        _hasher.Verify("correct horse battery staple", stored).Should().Be(PasswordVerification.Failed);

    [Fact]
    public void Tampered_cost_parameters_are_refused_before_any_work()
    {
        // A stored hash asking for 4 GiB and 1,000 passes must be rejected without computing it.
        const string abusive = "$argon2id$v=19$m=4194304,t=1000,p=1$AAECAwQFBgcICQoLDA0ODw$gYJZtjEAJqjg26xdLmknq8/bB7MiWPrE9hsYuA+SkIU";
        var stopwatch = Stopwatch.StartNew();
        _hasher.Verify("x", abusive).Should().Be(PasswordVerification.Failed);
        stopwatch.ElapsedMilliseconds.Should().BeLessThan(200);
    }

    [Fact]
    public void Dummy_verification_costs_about_as_much_as_a_real_one()
    {
        var real = _hasher.Hash("correct horse battery staple");
        _hasher.VerifyAgainstDummy("warm-up");
        var realTime = Stopwatch.StartNew();
        _hasher.Verify("wrong", real);
        realTime.Stop();
        var dummyTime = Stopwatch.StartNew();
        _hasher.VerifyAgainstDummy("wrong");
        dummyTime.Stop();

        dummyTime.Elapsed.Should().BeGreaterThan(realTime.Elapsed / 4, "unknown accounts must not answer noticeably faster");
    }
}
