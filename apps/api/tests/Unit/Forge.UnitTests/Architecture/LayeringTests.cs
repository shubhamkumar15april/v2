using System.Reflection;
using NetArchTest.Rules;

namespace Forge.UnitTests.Architecture;

/// <summary>
/// Dependency rules for the modular monolith: Host → Modules → BuildingBlocks, never the other way, and modules never
/// reference each other (see docs/architecture and docs/adr).
/// </summary>
public sealed class LayeringTests
{
    private static readonly Assembly SharedKernel = typeof(Forge.SharedKernel.Problems.ForgeProblemException).Assembly;
    private static readonly Assembly Application = typeof(Forge.Application.DependencyInjection).Assembly;
    private static readonly Assembly Modularity = typeof(Forge.Modularity.IForgeModule).Assembly;
    private static readonly Assembly Infrastructure = typeof(Forge.Infrastructure.DependencyInjection).Assembly;
    private static readonly Assembly Api = typeof(Forge.Api.Modules.ModuleRegistry).Assembly;

    private static readonly string[] Hosts = ["Forge.Api", "Forge.Worker", "Forge.Tools"];

    /// <summary>Every module assembly, discovered from the registry so new modules are covered automatically.</summary>
    private static string[] ModuleNames() =>
        [.. Forge.Api.Modules.ModuleRegistry.BuiltIn.Select(m => m.GetType().Assembly.GetName().Name!).Distinct()];

    public static TheoryData<string> ModuleAssemblies() => [.. ModuleNames()];

    private static Assembly Load(string name) => Assembly.Load(name);

    private static void AssertNoDependency(Assembly assembly, params string[] forbidden)
    {
        var result = Types.InAssembly(assembly).ShouldNot().HaveDependencyOnAny(forbidden).GetResult();
        result.IsSuccessful.Should().BeTrue(
            $"{assembly.GetName().Name} must not depend on {string.Join(", ", forbidden)}; offenders: {string.Join(", ", result.FailingTypeNames ?? [])}");
    }

    [Fact]
    public void SharedKernel_depends_only_on_nodatime() =>
        AssertNoDependency(SharedKernel, ["Forge.Application", "Forge.Modularity", "Forge.Infrastructure", "Forge.Modules", .. Hosts, "Microsoft.EntityFrameworkCore", "Microsoft.AspNetCore", "Npgsql", "System.Net.Http", "Hangfire"]);

    [Fact]
    public void Application_has_no_infrastructure_or_web_dependencies() =>
        AssertNoDependency(Application, ["Forge.Modularity", "Forge.Infrastructure", "Forge.Modules", .. Hosts, "Microsoft.EntityFrameworkCore", "Microsoft.AspNetCore", "Npgsql", "Hangfire"]);

    [Fact]
    public void Modularity_contract_has_no_persistence_or_host_dependencies() =>
        AssertNoDependency(Modularity, ["Forge.Infrastructure", "Forge.Modules", .. Hosts, "Microsoft.EntityFrameworkCore", "Npgsql", "Hangfire"]);

    [Theory]
    [MemberData(nameof(ModuleAssemblies))]
    public void Module_has_no_object_relational_mapper(string module) => AssertNoOrm(Load(module));

    /// <summary>ADR 0010: data access is plain Npgsql, in the infrastructure of the building blocks.</summary>
    [Fact]
    public void Building_blocks_have_no_object_relational_mapper()
    {
        foreach (var assembly in new[] { SharedKernel, Application, Modularity, Infrastructure })
        {
            AssertNoOrm(assembly);
        }
    }

    private static void AssertNoOrm(Assembly assembly) =>
        assembly.GetReferencedAssemblies().Select(name => name.Name).Should().NotContain(name => name!.Contains("EntityFramework", StringComparison.Ordinal));

    [Fact]
    public void Infrastructure_does_not_depend_on_hosts_or_modules() =>
        AssertNoDependency(Infrastructure, ["Forge.Modules", .. Hosts]);

    [Theory]
    [MemberData(nameof(ModuleAssemblies))]
    public void Module_does_not_depend_on_hosts_or_other_modules(string module)
    {
        var others = ModuleNames().Where(name => name != module);
        AssertNoDependency(Load(module), [.. Hosts, .. others]);
    }

    [Theory]
    [MemberData(nameof(ModuleAssemblies))]
    public void Module_domain_code_is_pure(string module)
    {
        var result = Types.InAssembly(Load(module))
            .That().ResideInNamespaceContaining(".Domain")
            .ShouldNot().HaveDependencyOnAny("Microsoft.EntityFrameworkCore", "Npgsql", "Microsoft.AspNetCore", "System.Net.Http", "Hangfire")
            .GetResult();
        result.IsSuccessful.Should().BeTrue($"{module}: domain rules must not depend on persistence, HTTP or jobs");
    }

    [Theory]
    [MemberData(nameof(ModuleAssemblies))]
    public void Module_endpoints_do_not_touch_persistence_directly(string module)
    {
        var result = Types.InAssembly(Load(module))
            .That().ImplementInterface(typeof(Forge.Modularity.IForgeModule))
            .ShouldNot().HaveDependencyOnAny("Microsoft.EntityFrameworkCore", "Npgsql")
            .GetResult();
        result.IsSuccessful.Should().BeTrue($"{module}: endpoints call use cases; persistence stays behind them");
    }

    // Canonical data flow inside a module (docs/architecture/data-flow.md):
    //   Endpoints (HTTP only) -> Application use case (rules, transaction, audit) -> Infrastructure store (SQL) -> PostgreSQL.

    [Theory]
    [MemberData(nameof(ModuleAssemblies))]
    public void Module_endpoints_never_run_sql_or_reach_stores(string module)
    {
        var result = Types.InAssembly(Load(module))
            .That().ResideInNamespaceContaining(".Endpoints")
            .ShouldNot().HaveDependencyOnAny("Microsoft.EntityFrameworkCore", "Npgsql", "Forge.Application.Abstractions.ISqlExecutor", $"{module}.Infrastructure")
            .GetResult();
        result.IsSuccessful.Should().BeTrue($"{module}: endpoints call one use case; SQL lives in Infrastructure stores. Offenders: {string.Join(", ", result.FailingTypeNames ?? [])}");
    }

    [Theory]
    [MemberData(nameof(ModuleAssemblies))]
    public void Module_use_cases_are_free_of_http_and_sql(string module)
    {
        var result = Types.InAssembly(Load(module))
            .That().ResideInNamespaceContaining(".Application")
            .ShouldNot().HaveDependencyOnAny("Microsoft.AspNetCore", "Microsoft.EntityFrameworkCore", "Npgsql", "Forge.Application.Abstractions.ISqlExecutor", $"{module}.Infrastructure", $"{module}.Endpoints")
            .GetResult();
        result.IsSuccessful.Should().BeTrue($"{module}: use cases depend on store interfaces, not on HTTP or SQL. Offenders: {string.Join(", ", result.FailingTypeNames ?? [])}");
    }

    [Theory]
    [MemberData(nameof(ModuleAssemblies))]
    public void Module_stores_do_not_depend_on_endpoints(string module)
    {
        var result = Types.InAssembly(Load(module))
            .That().ResideInNamespaceContaining(".Infrastructure")
            .ShouldNot().HaveDependencyOnAny("Microsoft.AspNetCore", $"{module}.Endpoints")
            .GetResult();
        result.IsSuccessful.Should().BeTrue($"{module}: stores are reached only through use cases");
    }

    [Fact]
    public void Host_api_contains_no_feature_endpoints()
    {
        var result = Types.InAssembly(Api)
            .Should().NotImplementInterface(typeof(Forge.Modularity.IForgeModule))
            .GetResult();
        result.IsSuccessful.Should().BeTrue("feature modules live in src/Modules, not in the host");
    }

    [Fact]
    public void Exceptions_follow_naming_and_problem_contract()
    {
        var result = Types.InAssemblies([SharedKernel, Application, Modularity, Infrastructure, Api])
            .That().Inherit(typeof(Exception))
            .Should().HaveNameEndingWith("Exception")
            .GetResult();
        result.IsSuccessful.Should().BeTrue();
    }
}
