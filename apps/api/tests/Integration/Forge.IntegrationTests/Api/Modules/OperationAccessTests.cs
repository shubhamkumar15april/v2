using System.Net;
using Forge.IntegrationTests.Api.Contract;
using Forge.Modularity;
using Forge.SharedKernel.Common;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.IntegrationTests.Api.Modules;

/// <summary>
/// Every operation in the contract, tried by everyone who may not use it. The list comes from the contract, so an
/// operation added later is covered without touching this file.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class OperationAccessTests(ApiDatabase database) : ApiModuleTest(database)
{
    /// <summary>A session may write 60 times a minute, so long sweeps change sessions before that.</summary>
    private const int CallsPerSession = 50;

    [Fact]
    public async Task Every_role_outside_the_group_is_refused()
    {
        var wrong = new List<string>();
        var tried = 0;
        foreach (var role in Roles.All)
        {
            var session = await Database.SeedSessionAsync(new SessionSeed { Role = role });
            var calls = 0;
            foreach (var operation in ContractOperations.All().Where(o => o.Roles.Count > 0 && !o.Roles.Contains(role)))
            {
                if (++calls % CallsPerSession == 0)
                {
                    session = await Database.SeedSessionAsync(new SessionSeed { Role = role });
                }

                tried++;
                var result = await SendAsync(new HttpMethod(operation.Method), operation.PathWith("x"), session);
                if (result.Status != HttpStatusCode.Forbidden || result.Code != "forbidden")
                {
                    wrong.Add($"{operation.Id} as {role}: {(int)result.Status}");
                }
            }
        }

        string.Join("\n", wrong).Should().BeEmpty();
        tried.Should().BeGreaterThan(250, "the contract lists the roles of every restricted operation");
    }

    /// <summary>An endpoint outside the permission catalogue would be decided by its role list alone, unseen by role assignments.</summary>
    [Fact]
    public async Task Every_restricted_endpoint_has_its_permission()
    {
        await using var factory = new ForgeApiFactory(Database.RuntimeConnection);
        using var client = factory.CreateApiClient();
        var restricted = factory.Services.GetServices<EndpointDataSource>().SelectMany(source => source.Endpoints).OfType<RouteEndpoint>()
            .Where(e => e.Metadata.GetMetadata<ForgeAccess>() is { Roles: not null, IsDeny: false } && e.RoutePattern.RawText?.Contains("/probe", StringComparison.Ordinal) != true)
            .ToList();
        restricted.Count.Should().BeGreaterThan(140);
        restricted.Where(e => e.Metadata.GetMetadata<OperationAccess>() is null).Select(e => e.DisplayName).Should().BeEmpty();
    }

    [Fact]
    public async Task Nothing_but_the_public_operations_answers_without_a_session()
    {
        var wrong = new List<string>();
        foreach (var operation in ContractOperations.All().Where(o => o.Policy != "public"))
        {
            // A session that never existed; a new one each time, so no shared request limit is reached.
            var stranger = new SeededSession("br_x", "usr_x", Forge.Infrastructure.Crypto.AppSecret.NewToken(), "x", Guid.NewGuid());
            var result = await SendAsync(new HttpMethod(operation.Method), operation.PathWith("x"), stranger);
            if (result.Status != HttpStatusCode.Unauthorized)
            {
                wrong.Add($"{operation.Id}: {(int)result.Status}");
            }
        }

        string.Join("\n", wrong).Should().BeEmpty();
    }

    [Fact]
    public async Task Every_write_needs_the_security_token()
    {
        var wrong = new List<string>();
        var session = await Database.SeedSessionAsync();
        var calls = 0;
        foreach (var operation in ContractOperations.All().Where(o => o.IsWrite && !o.Path.StartsWith("/webhooks/", StringComparison.Ordinal)))
        {
            if (++calls % CallsPerSession == 0)
            {
                session = await Database.SeedSessionAsync();
            }

            var result = await SendWithoutTokenAsync(new HttpMethod(operation.Method), operation.PathWith("x"), session);
            if (result.Status != HttpStatusCode.Forbidden || result.Code != "csrf-validation-failed")
            {
                wrong.Add($"{operation.Id}: {(int)result.Status}");
            }
        }

        string.Join("\n", wrong).Should().BeEmpty();
        calls.Should().BeGreaterThan(80);
    }
}
