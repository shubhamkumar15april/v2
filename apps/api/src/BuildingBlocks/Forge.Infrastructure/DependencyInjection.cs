using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Infrastructure.Audit;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Idempotency;
using Forge.Infrastructure.Jobs;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Outbound;
using Forge.Infrastructure.Persistence;
using Forge.Infrastructure.Security;
using Forge.Infrastructure.Security.Supabase;
using Forge.Infrastructure.Security.Tokens;
using Forge.SharedKernel.Access;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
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

        services.AddSingleton<IClock>(Time.MillisecondClock.System);
        services.AddSingleton<ForgeDataSources>();
        services.AddSingleton<Capacity.CapacityMonitor>();
        services.AddSingleton(sp => RowSecurity.Parse(sp.GetRequiredService<IConfiguration>()[RowSecurity.Setting]));
        services.AddScoped(sp => new ForgeSession(sp.GetRequiredService<ForgeDataSources>().Runtime, sp.GetRequiredService<RowSecurity>()));
        services.AddScoped<IDataScope>(sp => sp.GetRequiredService<ForgeSession>());
        services.AddScoped<IUnitOfWork, ForgeUnitOfWork>();
        services.AddScoped<ISqlExecutor, SqlExecutor>();
        services.AddScoped<IBranchDirectory, BranchDirectory>();
        // Shared key ring for every api/worker instance (antiforgery, auth handlers, Hangfire dashboard).
        services.AddForgeDataProtection();
        services.AddScoped<IDatabaseHealthProbe, DatabaseHealthProbe>();

        services.AddSingleton<AppSecret>();
        services.AddSingleton<ConnectorSecretProtector>();
        services.AddSingleton<MfaSecretProtector>();
        services.AddSingleton<IHealthData, HealthDataProtector>();
        services.AddScoped<IKeysetCursorCodec, KeysetCursorCodec>();
        services.AddSingleton<IPasswordHasher, Security.Passwords.Argon2idPasswordHasher>();

        services.AddHttpContextAccessor();
        services.AddMemoryCache();
        services.AddSingleton<ForgeCookies>();
        services.AddSingleton<ClientAddressResolver>();
        services.AddSingleton<BurstThrottle>();
        services.AddSingleton<SessionFailureGuard>();
        services.AddSingleton<CsrfProtector>();
        services.AddSingleton<AccessTokenService>();
        services.AddSingleton<SupabaseAuthBridge>();
        services.AddSingleton(sp => PermissionMode.Parse(sp.GetRequiredService<IConfiguration>()[PermissionMode.Setting]));
        services.AddSingleton<OrganizationTables>();
        services.AddScoped<IRoleAssignments, RoleAssignments>();
        services.AddScoped<IApprovals, Approvals>();
        services.AddScoped<SessionAuthenticator>();
        services.AddScoped<ApiKeyAuthenticator>();
        services.AddScoped<HttpCurrentSession>();
        services.AddScoped<ICurrentSession>(sp => sp.GetRequiredService<HttpCurrentSession>());
        services.AddScoped<ISystemSession>(sp => sp.GetRequiredService<HttpCurrentSession>());
        services.AddScoped<IRequestThrottle, RequestThrottle>();
        services.AddScoped<IPasswordVerifier, SupabasePasswordVerifier>();
        services.AddScoped<IUserSessions, UserSessions>();
        services.AddScoped<IStockLedger, StockLedger>();
        services.AddScoped<IRecheckGuard, RecheckGuard>();
        services.AddScoped<IOwnerStepUp, OwnerStepUp>();
        services.AddHttpClient(SupabaseAuthBridge.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(8));
        services.AddScoped<IAuthIdentityEraser, SupabaseIdentityEraser>();
        services.AddScoped<IIdentityProvider, Security.Identity.SupabaseIdentityProvider>();
        services.AddScoped<IWebSession, Security.Identity.WebSession>();
        services.AddSingleton<ISecretHasher, Security.Identity.SecretHasher>();
        services.AddSingleton<IMfaSecrets, Security.Identity.MfaSecrets>();
        services.AddForgeOutboundHttp();
        services.AddSingleton<IdmsClient>();
        services.AddSingleton<IProviderConnectivity, ProviderConnectivity>();
        services.AddSingleton<IPaymentGateway, RazorpayGateway>();
        services.AddSingleton<IBiometricGateway, BiometricGateway>();
        services.AddScoped<MemberBiometricSync>();
        services.AddScoped<IMemberBiometricSync>(sp => sp.GetRequiredService<MemberBiometricSync>());

        services.AddAuthentication(ForgeAuthenticationHandler.SchemeName)
            .AddScheme<AuthenticationSchemeOptions, ForgeAuthenticationHandler>(ForgeAuthenticationHandler.SchemeName, null);

        services.AddScoped<IBranchEmail, BranchEmail>();
        services.AddScoped<AccountNotices>();
        services.AddScoped<IAuditWriter, AuditWriter>();
        services.AddSingleton<KnownColumns>();
        services.AddScoped<IDatabaseSchema, DatabaseSchema>();
        services.AddScoped<IIdempotencyService, IdempotencyService>();
        services.AddScoped<IPersonDetailsStore, PersonDetailsStore>();
        services.AddScoped<MaintenanceJob>();
        services.AddScoped<RecurringTaskJob>();
        services.AddSingleton<Forge.Application.Jobs.BranchRuns>();
        services.AddScoped<Forge.Application.Jobs.IMaintenanceTask, ExpiryCleanupTask>();
        return services;
    }

    /// <summary>For the worker: its work belongs to no one person, until a job narrows it to a branch.</summary>
    public static IServiceCollection AddForgeSystemScope(this IServiceCollection services) =>
        services.AddScoped(sp => new ForgeSession(
            sp.GetRequiredService<ForgeDataSources>().Runtime, sp.GetRequiredService<RowSecurity>(), DataScope.System));

    /// <summary>For the API: door updates run after the answer instead of holding a save up. Jobs do them directly.</summary>
    public static IServiceCollection AddForgeDoorWorkQueue(this IServiceCollection services)
    {
        services.AddSingleton<DoorWorkQueue>();
        services.AddHostedService(sp => sp.GetRequiredService<DoorWorkQueue>());
        services.AddScoped<IMemberBiometricSync, QueuedMemberBiometricSync>();
        return services;
    }

    /// <summary>
    /// Data Protection with the key ring in <c>forge.data_protection_keys</c> (shared by all instances),
    /// encrypted at rest under a key derived from the app secret.
    /// </summary>
    public static IServiceCollection AddForgeDataProtection(this IServiceCollection services)
    {
        services.AddDataProtection()
            .SetApplicationName("forge");
        services.AddOptions<Microsoft.AspNetCore.DataProtection.KeyManagement.KeyManagementOptions>()
            .Configure<AppSecret, ForgeDataSources>((options, secret, dataSources) =>
            {
                options.XmlRepository = new DataProtectionKeyRepository(dataSources);
                options.XmlEncryptor = new AppSecretXmlEncryptor(secret);
            });
        return services;
    }

    /// <summary>Resolves validated options eagerly (fails fast at startup).</summary>
    public static ForgeOptions GetForgeOptions(this IServiceProvider services) =>
        services.GetRequiredService<IOptions<ForgeOptions>>().Value;
}
