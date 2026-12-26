using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Infrastructure.Persistence;
using Forge.Modularity;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;

namespace Forge.IntegrationTests.Api.Hosting;

/// <summary>
/// Test-only module whose endpoints exercise every branch of the shared pipeline (access levels, CSRF, JSON input,
/// SQLSTATE mapping, rate-limit tiers) exactly as a migrated feature module would use it.
/// </summary>
internal sealed class ProbeModule : IForgeModule
{
    public string Name => "Probe";

    public void MapEndpoints(RouteGroupBuilder api)
    {
        api.MapGet("/probe/session", (ICurrentSession current) =>
            Results.Ok(new { current.Require().UserId, current.Require().Role, current.Require().BranchId }))
            .WithForgeAccess(ForgeAccess.Session);

        api.MapPost("/probe/desk", async (HttpRequest request, CancellationToken ct) =>
        {
            var body = await JsonBody.ReadAsync(request, cancellationToken: ct);
            return Results.Ok(new { name = Input.RequiredString(Input.Get(body, "name"), "name") });
        }).WithForgeAccess(ForgeAccess.Desk);

        api.MapGet("/probe/owners/{id}", (string id) => Results.Ok(new { id })).WithForgeAccess(ForgeAccess.Owners);

        api.MapPost("/probe/conflict", async (ForgeDbContext db, CancellationToken ct) =>
        {
            var id = $"br_{Guid.NewGuid():N}";
            const string sql = """
                INSERT INTO forge.branches (id,name,time_zone,currency,default_country_code,financial_year_start_month,is_default,version,created_at)
                VALUES ({0},{1},'UTC','INR','IN',4,false,1,now())
                """;
            await db.Database.ExecuteSqlRawAsync(sql, [id, $"Dup {id}"], ct);
            await db.Database.ExecuteSqlRawAsync(sql, [id, $"Dup {id}"], ct);
            return Results.Ok();
        }).WithForgeAccess(ForgeAccess.Session);

        api.MapGet("/auth/probe", () => Results.Ok(new { ok = true })).WithForgeAccess(ForgeAccess.Public);

        // Open to API keys, as approved operations will be; the last one by mistake.
        api.MapGet("/probe/public", (ICurrentSession current) =>
            Results.Ok(new { current.Require().UserId, current.Require().Role, current.Require().BranchId }))
            .WithForgeAccess(ForgeAccess.Desk).WithPublicApi("probe");
        api.MapPost("/probe/public", () => Results.Ok(new { ok = true })).WithForgeAccess(ForgeAccess.Desk).WithPublicApi("probe");
        api.MapGet("/probe/public-owners", () => Results.Ok(new { leaked = true })).WithForgeAccess(ForgeAccess.Owners).WithPublicApi("probe");

        // Deliberately mapped without .WithForgeAccess(...): the registry must deny it by default.
        api.MapGet("/probe/unguarded", () => Results.Ok(new { leaked = true }));
    }
}
