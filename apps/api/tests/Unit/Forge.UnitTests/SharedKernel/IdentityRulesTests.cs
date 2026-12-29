using System.Text.Json;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;

namespace Forge.UnitTests.SharedKernel;

public sealed class IdentityRulesTests
{
    [Fact]
    public void Role_groups_match_access_ts()
    {
        Roles.All.Should().Equal("owner", "manager", "reception", "trainer", "member");
        Roles.Owners.Should().Equal("owner");
        Roles.Management.Should().Equal("owner", "manager");
        Roles.Desk.Should().Equal("owner", "manager", "reception");
        Roles.Payers.Should().Equal("owner", "manager", "reception", "member");
        Roles.Staff.Should().Equal("owner", "manager", "reception", "trainer");
    }

    [Theory]
    [InlineData("owner", 13, "refunds")]
    [InlineData("manager", 9, "accounts_limited")]
    [InlineData("reception", 5, "billing_record")]
    [InlineData("trainer", 5, "maintenance")]
    [InlineData("member", 2, "classes_read")]
    public void Session_permissions_match_session_ts(string role, int count, string sample)
    {
        var permissions = Roles.PermissionsFor(role);
        permissions.Should().HaveCount(count).And.Contain(sample);
    }

    [Theory]
    [InlineData("guest", false)]
    [InlineData("OWNER", false)]
    [InlineData("trainer", true)]
    [InlineData(null, false)]
    public void IsKnown_is_case_sensitive(string? role, bool expected) => Roles.IsKnown(role).Should().Be(expected);

    [Theory]
    [InlineData("short")]
    [InlineData("")]
    [InlineData(null)]
    public void Too_short_passwords_are_rejected_with_bff_message(string? password)
    {
        var act = () => PasswordPolicy.Validate(password);
        act.Should().Throw<ForgeProblemException>()
            .Which.Should().Match<ForgeProblemException>(p => p.Status == 422 && p.Code == "validation-error"
                && p.Message == "Password must be between 12 and 256 characters.");
    }

    [Fact]
    public void Overlong_and_nul_passwords_are_rejected()
    {
        FluentActions.Invoking(() => PasswordPolicy.Validate(new string('a', 257))).Should().Throw<ForgeProblemException>();
        FluentActions.Invoking(() => PasswordPolicy.Validate("abcdefghijkl\0m")).Should().Throw<ForgeProblemException>();
    }

    /// <summary>The cases password.test.ts runs in the BFF: both must judge a password alike.</summary>
    [Fact]
    public void Easy_passwords_are_rejected_like_in_the_bff()
    {
        using var file = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contract", "passwords.json")));
        string[] Read(string name) => [.. file.RootElement.GetProperty(name).EnumerateArray().Select(p => p.GetString()!)];
        var about = Read("about");
        foreach (var password in Read("easy"))
        {
            FluentActions.Invoking(() => PasswordPolicy.Validate(password, about)).Should().Throw<ForgeProblemException>(password)
                .WithMessage("This password is easy to guess. Avoid common words, number rows and your own name.");
        }

        foreach (var password in Read("strong"))
        {
            PasswordPolicy.Validate(password, about).Should().Be(password);
        }

        PasswordPolicy.Validate("Kapoor-Kapoor-1", "Asha Rao").Should().Be("Kapoor-Kapoor-1");
    }

    [Fact]
    public void Valid_password_is_returned_unchanged() =>
        PasswordPolicy.Validate("  correct horse battery staple ").Should().Be("  correct horse battery staple ");
}
