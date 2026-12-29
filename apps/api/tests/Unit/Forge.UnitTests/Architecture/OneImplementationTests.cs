using System.Text.RegularExpressions;

namespace Forge.UnitTests.Architecture;

/// <summary>
/// Every business rule and every kind of record has one authoritative implementation. This names the file that holds it and
/// fails when a second one appears: use what that file offers instead of writing the SQL again. The web app has the same test
/// (tests/unit/server/one-implementation.test.ts).
/// </summary>
public sealed partial class OneImplementationTests
{
    private static readonly Lazy<IReadOnlyList<(string Name, string Text)>> Sources = new(ReadSources);

    public static TheoryData<string, string, string> Owners() => new()
    {
        { "the renewal window", "'renewalWindowDays'", "RenewalRules.cs" },
        { "whether a plan was renewed", @"NOT EXISTS[^)]*previous_membership_id=", "RenewalRules.cs" },
        { "the grace days", "'graceDays'", "MemberRules.cs" },
        { "what is left to pay", @"sum\([\w.]*amount_minor\)[\s\S]{0,60}payment_allocations\s+(\w+\s+)?WHERE (\w+\.)?invoice_id=\{?\w+\}?\.id", "BalanceRules.cs" },
        { "recording a payment", @"INSERT INTO forge\.payments\b", "LedgerStore.cs" },
        { "putting a payment toward invoices", @"INSERT INTO forge\.payment_allocations\b", "LedgerStore.cs" },
        { "moving stock", @"INSERT INTO forge\.inventory_movements\b", "StockLedger.cs" },
        { "recording an expense", @"INSERT INTO forge\.expenses\b", "ExpenseStore.cs" },
        { "making an account", @"INSERT INTO forge\.users\b", "IdentityStore.cs" },
        { "ending a session", @"UPDATE forge\.sessions SET revoked_at", "UserSessions.cs" },
    };

    [Theory]
    [MemberData(nameof(Owners))]
    public void There_is_one_implementation_of(string what, string pattern, string file)
    {
        var rule = new Regex(pattern, RegexOptions.CultureInvariant, TimeSpan.FromSeconds(10));
        Sources.Value.Where(source => rule.IsMatch(source.Text)).Select(source => source.Name).Should().Equal([file], $"{what} belongs there only");
    }

    private static List<(string Name, string Text)> ReadSources()
    {
        var folder = new DirectoryInfo(AppContext.BaseDirectory);
        while (folder is not null && !File.Exists(Path.Combine(folder.FullName, "apps", "api", "Forge.slnx")))
        {
            folder = folder.Parent;
        }

        folder.Should().NotBeNull("the tests run from inside the repository");
        return [.. Directory.EnumerateFiles(Path.Combine(folder!.FullName, "apps", "api", "src"), "*.cs", SearchOption.AllDirectories)
            .Where(path => !BuildOutput().IsMatch(path))
            .Select(path => (Path.GetFileName(path), File.ReadAllText(path)))];
    }

    [GeneratedRegex(@"[\\/](bin|obj)[\\/]")]
    private static partial Regex BuildOutput();
}
