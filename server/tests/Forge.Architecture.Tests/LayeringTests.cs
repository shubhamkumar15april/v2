using System.Reflection;
using NetArchTest.Rules;

namespace Forge.Architecture.Tests;

/// <summary>Clean Architecture dependency rules (docs/migration/FolderStructureMapping.md §4).</summary>
public sealed class LayeringTests
{
    private static readonly Assembly SharedKernel = typeof(Forge.SharedKernel.Problems.ForgeProblemException).Assembly;
    private static readonly Assembly Domain = typeof(Forge.Domain.Common.Roles).Assembly;
    private static readonly Assembly Application = typeof(Forge.Application.DependencyInjection).Assembly;
    private static readonly Assembly Infrastructure = typeof(Forge.Infrastructure.DependencyInjection).Assembly;
    private static readonly Assembly Api = typeof(Forge.Api.Modules.IForgeModule).Assembly;

    private static void AssertNoDependency(Assembly assembly, params string[] forbidden)
    {
        var result = Types.InAssembly(assembly).ShouldNot().HaveDependencyOnAny(forbidden).GetResult();
        result.IsSuccessful.Should().BeTrue(
            $"{assembly.GetName().Name} must not depend on {string.Join(", ", forbidden)}; offenders: {string.Join(", ", result.FailingTypeNames ?? [])}");
    }

    [Fact]
    public void SharedKernel_is_dependency_free() =>
        AssertNoDependency(SharedKernel, "Forge.Domain", "Forge.Application", "Forge.Infrastructure", "Forge.Api", "NodaTime", "Microsoft.EntityFrameworkCore", "Microsoft.AspNetCore");

    [Fact]
    public void Domain_depends_only_on_shared_kernel_and_nodatime() =>
        AssertNoDependency(Domain, "Forge.Application", "Forge.Infrastructure", "Forge.Api", "Microsoft.EntityFrameworkCore", "Microsoft.AspNetCore", "Npgsql", "System.Net.Http");

    [Fact]
    public void Application_has_no_infrastructure_or_web_dependencies() =>
        AssertNoDependency(Application, "Forge.Infrastructure", "Forge.Api", "Microsoft.EntityFrameworkCore", "Microsoft.AspNetCore", "Npgsql", "Hangfire");

    [Fact]
    public void Infrastructure_does_not_depend_on_hosts() =>
        AssertNoDependency(Infrastructure, "Forge.Api", "Forge.Worker");

    [Fact]
    public void Feature_modules_do_not_reference_ef_core_directly()
    {
        var result = Types.InAssembly(Api)
            .That().ResideInNamespaceStartingWith("Forge.Api.Modules")
            .ShouldNot().HaveDependencyOnAny("Microsoft.EntityFrameworkCore", "Npgsql")
            .GetResult();
        result.IsSuccessful.Should().BeTrue("endpoints call application use cases; persistence stays in Infrastructure");
    }

    [Fact]
    public void Exceptions_follow_naming_and_problem_contract()
    {
        var result = Types.InAssemblies([SharedKernel, Domain, Application, Infrastructure, Api])
            .That().Inherit(typeof(Exception))
            .Should().HaveNameEndingWith("Exception")
            .GetResult();
        result.IsSuccessful.Should().BeTrue();
    }
}
