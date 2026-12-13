using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Infrastructure.Audit;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Idempotency;
using Forge.Infrastructure.Jobs;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Security.Supabase;
using Forge.Infrastructure.Security.Tokens;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Options;
using NodaTime;

namespace Forge.Infrastructure;

public static class DependencyInjection
{
    /// <summary>Registers options, persistence, crypto, security and audit/idempotency services shared by API and Worker.</summary>
    public static IServiceCollection AddForgeInfrastructure(this IServiceCollection services, IConfiguration configuration)
    {
        ArgumentNullException.ThrowIfNull(configuration);
        services.AddOptions<ForgeOptions>()
            .Bind(configuration.GetSection(ForgeOptions.SectionName))
            .ValidateOnStart();
        services.AddSingleton<FluentValidation.IValidator<ForgeOptions>, ForgeOptionsValidator>();
        services.AddSingleton<IValidateOptions<ForgeOptions>, FluentValidateOptions<ForgeOptions>>();

        services.AddSingleton<IClock>(NodaTime.SystemClock.Instance);
        services.AddSingleton<ForgeDataSources>();
        services.AddDbContext<ForgeDbContext>((sp, builder) =>
            ForgeDbContextOptions.Configure(builder, sp.GetRequiredService<ForgeDataSources>().Runtime));
        services.AddScoped<ForgeUnitOfWork>();
        // Shared key ring for every api/worker instance (antiforgery, auth handlers, Hangfire dashboard).
        services.AddForgeDataProtection();
        services.AddScoped<IDatabaseHealthProbe, DatabaseHealthProbe>();

        services.AddSingleton<AppSecret>();
        services.AddSingleton<ConnectorSecretProtector>();
        services.AddSingleton<MfaSecretProtector>();
        services.AddScoped<IKeysetCursorCodec, KeysetCursorCodec>();
        services.AddSingleton<IPasswordHasher, Security.Passwords.Argon2idPasswordHasher>();

        services.AddHttpContextAccessor();
        services.AddMemoryCache();
        services.AddSingleton<ForgeCookies>();
        services.AddSingleton<ClientAddressResolver>();
        services.AddSingleton<BurstThrottle>();
        services.AddSingleton<CsrfProtector>();
        services.AddSingleton<AccessTokenService>();
        services.AddSingleton<SupabaseAuthBridge>();
        services.AddScoped<SessionAuthenticator>();
        services.AddScoped<ICurrentSession, HttpCurrentSession>();
        services.AddHttpClient(SupabaseAuthBridge.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(8));

        services.AddAuthentication(ForgeAuthenticationHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, ForgeAuthenticationHandler>(ForgeAuthenticationHandler.SchemeName, null);

        services.AddScoped<IAuditWriter, AuditWriter>();
        services.AddScoped<IIdempotencyService, IdempotencyService>();
        services.AddScoped<MaintenanceJob>();
        return services;
    }

    /// <summary>
    /// Data Protection with the key ring in <c>forge.data_protection_keys</c> (shared by all instances),
    /// encrypted at rest under a key derived from the app secret.
    /// </summary>
    public static IServiceCollection AddForgeDataProtection(this IServiceCollection services)
    {
        services.AddDataProtection()
            .SetApplicationName("forge")
            .PersistKeysToDbContext<ForgeDbContext>();
        services.AddOptions<Microsoft.AspNetCore.DataProtection.KeyManagement.KeyManagementOptions>()
            .Configure<AppSecret>((options, secret) => options.XmlEncryptor = new AppSecretXmlEncryptor(secret));
        return services;
    }

    /// <summary>Resolves validated options eagerly (fails fast at startup).</summary>
    public static ForgeOptions GetForgeOptions(this IServiceProvider services) =>
        services.GetRequiredService<IOptions<ForgeOptions>>().Value;
}
