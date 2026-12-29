using System.Text.Json;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;

namespace Forge.UnitTests.SharedKernel;

/// <summary>
/// The C# catalogue is the shared file (packages/api-contract/permissions.json), and comes to the same decisions as the
/// web server, whose tests/integration/server/permissions.test.ts checks the same things.
/// </summary>
public sealed class PermissionCatalogueTests
{
    private static readonly JsonElement Shared = Read("permissions.json");

    [Fact]
    public void Holds_what_the_shared_file_says()
    {
        PermissionCatalogue.AllRoles.Select(r => r.Key).Should().Equal(Shared.GetProperty("roles").EnumerateArray().Select(r => r.GetProperty("key").GetString()));
        PermissionCatalogue.All.Should().HaveCount(Shared.GetProperty("permissions").GetArrayLength());
        foreach (var row in Shared.GetProperty("permissions").EnumerateArray())
        {
            var mine = PermissionCatalogue.Permission(row.GetProperty("key").GetString()!)!;
            mine.Area.Should().Be(row.GetProperty("area").GetString());
            mine.Full.Should().Equal(Texts(row, "full"));
            mine.On.Should().Equal(Texts(row, "on"));
            mine.Off.Should().Equal(Texts(row, "off"));
            mine.Today.Should().Equal(Texts(row, "today"));
        }

        foreach (var operation in Shared.GetProperty("operations").EnumerateObject())
        {
            PermissionCatalogue.ForOperation(operation.Name).Should().Be(operation.Value.GetString());
        }
    }

    /// <summary>With nothing switched on, everybody may call exactly what they could before.</summary>
    [Fact]
    public void Keeps_the_recorded_access_until_an_area_is_switched_on()
    {
        var wrong = new List<string>();
        foreach (var operation in Read("access-baseline.json").GetProperty("operations").EnumerateObject())
        {
            var recorded = operation.Value.GetString()!;
            if (recorded is "public" or "session" or "api-key")
            {
                continue;
            }

            var permission = PermissionCatalogue.ForOperation(operation.Name);
            wrong.AddRange(Roles.All
                .Where(role => SessionAccess.Of(role, null, PermissionMode.Off).Permissions.Contains(permission ?? string.Empty) != recorded.Split(' ').Contains(role))
                .Select(role => $"{operation.Name} as {role}"));
        }

        string.Join("\n", wrong).Should().BeEmpty();
    }

    [Fact]
    public void Takes_a_change_only_where_the_catalogue_lets_it()
    {
        var refund = PermissionCatalogue.Permission(Permissions.PaymentsRefund)!;
        PermissionCatalogue.Allows(Grant("manager"), refund).Should().BeFalse();
        PermissionCatalogue.Allows(Grant("manager", (Permissions.PaymentsRefund, true)), refund).Should().BeTrue();
        PermissionCatalogue.Allows(Grant("reception", (Permissions.PaymentsRefund, true)), refund).Should().BeFalse("reception can never be given it");
        PermissionCatalogue.Allows(Grant("org_head", (Permissions.PaymentsRefund, false)), refund).Should().BeTrue("a head always has it");
    }

    [Theory]
    [InlineData(null, 0, false)]
    [InlineData("off", 0, false)]
    [InlineData("compare", 0, true)]
    [InlineData("payments, reports", 2, true)]
    [InlineData("ALL", -1, true)]
    public void Reads_the_setting(string? value, int areas, bool reads)
    {
        var mode = PermissionMode.Parse(value);
        mode.Areas.Should().HaveCount(areas < 0 ? PermissionCatalogue.Areas.Count : areas);
        mode.UsesAssignments.Should().Be(reads);
    }

    [Fact]
    public void Gives_somebody_without_assignments_nothing_once_they_decide()
    {
        var access = SessionAccess.Of("owner", new StoredAccess("org_1", "Gym", []), PermissionMode.Parse("all"));
        access.Permissions.Should().BeEmpty();
        access.Everywhere.Should().BeEmpty();
    }

    private static RoleGrant Grant(string role, params (string Key, bool On)[] changes) =>
        new(role, "br_1", changes.ToDictionary(c => c.Key, c => c.On, StringComparer.Ordinal));

    private static IEnumerable<string?> Texts(JsonElement row, string property) => row.GetProperty(property).EnumerateArray().Select(v => v.GetString());

    private static JsonElement Read(string file) => JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "contract", file))).RootElement;
}
