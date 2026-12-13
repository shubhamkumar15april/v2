using Forge.Infrastructure;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.Infrastructure.Tests.Database;

/// <summary>The Data Protection key ring lives in PostgreSQL, so every api/worker instance shares it.</summary>
[Collection(PostgresCollection.Name)]
public sealed class DataProtectionTests(PostgresFixture db)
{
    private ServiceProvider Instance()
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddSingleton(TestOptions.Wrap(new ForgeOptions { AppSecret = ParityVectors.AppSecretValue, Database = new DatabaseOptions { Runtime = db.RuntimeConnection } }));
        services.AddSingleton<ForgeDataSources>();
        services.AddDbContext<ForgeDbContext>((sp, builder) => ForgeDbContextOptions.Configure(builder, sp.GetRequiredService<ForgeDataSources>().Runtime));
        services.AddSingleton(TestOptions.Secret());
        services.AddForgeDataProtection();
        return services.BuildServiceProvider();
    }

    [Fact]
    public async Task Keys_persist_in_the_database_and_are_shared_between_instances()
    {
        await using var first = Instance();
        var protectedValue = first.GetRequiredService<IDataProtectionProvider>().CreateProtector("forge.test").Protect("hello");

        await using var second = Instance();
        second.GetRequiredService<IDataProtectionProvider>().CreateProtector("forge.test").Unprotect(protectedValue).Should().Be("hello");

        (await db.ScalarAsync<long>("SELECT count(*) FROM forge.data_protection_keys")).Should().BeGreaterThan(0);
        var stored = await db.ScalarAsync<string>("SELECT string_agg(xml, '') FROM forge.data_protection_keys");
        stored.Should().Contain("forgeEncryptedKey").And.NotContain("<masterKey", "key material must be encrypted at rest");
    }
}
