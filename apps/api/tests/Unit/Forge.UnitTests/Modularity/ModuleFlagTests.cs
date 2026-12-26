using Forge.Api.Modules;
using Microsoft.Extensions.Configuration;

namespace Forge.UnitTests.Modularity;

/// <summary>Every module says in <c>appsettings.json</c> and in the container stack which backend answers it.</summary>
public sealed class ModuleFlagTests
{
    private static readonly string Repository = FindRepository();

    private static string FindRepository()
    {
        var folder = new DirectoryInfo(AppContext.BaseDirectory);
        while (folder is not null && !File.Exists(Path.Combine(folder.FullName, "apps", "api", "Forge.slnx")))
        {
            folder = folder.Parent;
        }

        return folder?.FullName ?? throw new InvalidOperationException("The repository root was not found.");
    }

    private static string[] Names => ModuleRegistry.BuiltIn.Select(m => m.Name).Order(StringComparer.Ordinal).ToArray();

    [Fact]
    public void Appsettings_lists_every_module_and_only_Health_is_on()
    {
        var flags = new ConfigurationBuilder()
            .AddJsonFile(Path.Combine(Repository, "apps", "api", "src", "Host", "Forge.Api", "appsettings.json"))
            .Build()
            .GetSection(ModuleRegistry.FlagSection)
            .GetChildren()
            .ToDictionary(flag => flag.Key, flag => bool.Parse(flag.Value!), StringComparer.Ordinal);

        flags.Keys.Order(StringComparer.Ordinal).Should().Equal(Names);
        flags.Where(flag => flag.Value).Select(flag => flag.Key).Should().Equal("Health");
    }

    [Fact]
    public void The_container_stack_can_switch_every_module()
    {
        const string prefix = "Forge__Migration__Modules__";
        var switches = File.ReadLines(Path.Combine(Repository, "infra", "docker", "compose.yaml"))
            .Select(line => line.Trim())
            .Where(line => line.StartsWith(prefix, StringComparison.Ordinal))
            .Select(line => line[prefix.Length..line.IndexOf(':', StringComparison.Ordinal)])
            .Order(StringComparer.Ordinal);

        switches.Should().Equal(Names);
    }
}
