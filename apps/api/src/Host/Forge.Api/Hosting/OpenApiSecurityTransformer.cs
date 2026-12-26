using System.Text.Json.Nodes;
using Forge.Api.Pipeline;
using Forge.Infrastructure.Options;
using Forge.Infrastructure.Security;
using Forge.Modularity;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

namespace Forge.Api.Hosting;

/// <summary>
/// Documents how every operation is protected, from the same <see cref="ForgeAccess"/> metadata the pipeline enforces:
/// <c>components.securitySchemes</c> (session cookie, access-token cookie, CSRF header), a per-operation
/// <c>security</c> requirement (CSRF added for unsafe methods), <c>x-forge-access</c> (<c>public</c>, <c>session</c>,
/// <c>api-key</c> or the policy and its roles), <c>x-forge-exposure</c> with <c>x-forge-scope</c> (what API keys may call)
/// and <c>x-forge-rate-limit</c> (its <see cref="RatePolicy"/> class). ContractDiffTests and the BFF contract test hold both backends to it.
/// </summary>
internal static class OpenApiSecurityTransformer
{
    public const string AccessExtension = "x-forge-access";
    public const string ExposureExtension = "x-forge-exposure";
    public const string ScopeExtension = "x-forge-scope";
    public const string RateLimitExtension = "x-forge-rate-limit";
    public const string ApiKeyScheme = "forgeApiKey";
    public const string SessionScheme = "forgeSession";
    public const string AccessTokenScheme = "forgeAccessToken";
    public const string CsrfScheme = "csrfToken";

    public static Task TransformAsync(OpenApiDocument document, OpenApiDocumentTransformerContext context, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(document);
        ArgumentNullException.ThrowIfNull(context);
        document.Components ??= new OpenApiComponents();
        document.Components.SecuritySchemes ??= new Dictionary<string, IOpenApiSecurityScheme>();
        document.Components.SecuritySchemes[SessionScheme] = new OpenApiSecurityScheme
        {
            Type = SecuritySchemeType.ApiKey,
            In = ParameterLocation.Cookie,
            Name = ForgeCookies.Session,
            Description = "Opaque session token (HttpOnly, SameSite=Lax, Secure over HTTPS); a new one is issued at sign-in and after an MFA or password change.",
        };
        document.Components.SecuritySchemes[AccessTokenScheme] = new OpenApiSecurityScheme
        {
            Type = SecuritySchemeType.ApiKey,
            In = ParameterLocation.Cookie,
            Name = ForgeCookies.AccessToken,
            Description = "Short-lived signed access token (when enabled); its session row is re-checked periodically.",
        };
        document.Components.SecuritySchemes[CsrfScheme] = new OpenApiSecurityScheme
        {
            Type = SecuritySchemeType.ApiKey,
            In = ParameterLocation.Header,
            Name = CsrfProtector.HeaderName,
            Description = "Required on every unsafe method (POST, PUT, PATCH, DELETE), together with a same-origin Origin/Referer.",
        };

        document.Components.SecuritySchemes[ApiKeyScheme] = new OpenApiSecurityScheme
        {
            Type = SecuritySchemeType.Http,
            Scheme = "bearer",
            Description = "API key (frg_key_…) an Owner made for one branch, for operations marked x-forge-exposure: public. From servers only; never put a key in a web page or app.",
        };

        var access = new Dictionary<string, (ForgeAccess Access, PublicApi? Public)>(StringComparer.OrdinalIgnoreCase);
        foreach (var description in context.DescriptionGroups.SelectMany(g => g.Items))
        {
            if (description.ActionDescriptor.EndpointMetadata.OfType<ForgeAccess>().LastOrDefault() is { } found && description.HttpMethod is { } verb)
            {
                access[$"{verb} /{description.RelativePath}"] = (found, description.ActionDescriptor.EndpointMetadata.OfType<PublicApi>().LastOrDefault());
            }
        }

        foreach (var (path, item) in document.Paths)
        {
            foreach (var (method, operation) in item.Operations ?? [])
            {
                if (!access.TryGetValue($"{method.Method} {path}", out var found))
                {
                    continue;
                }

                operation.Extensions ??= new Dictionary<string, IOpenApiExtension>();
                var (rule, published) = found;
                operation.Extensions[AccessExtension] = new JsonNodeExtension(Describe(rule));
                operation.Extensions[ExposureExtension] = new JsonNodeExtension(JsonValue.Create(published is null ? "internal" : "public"));
                operation.Extensions[RateLimitExtension] = new JsonNodeExtension(
                    JsonValue.Create(RatePolicy.ClassOf(method.Method, path[ApiPaths.Prefix.Length..], rule)));
                if (published?.Scope is { } scope)
                {
                    operation.Extensions[ScopeExtension] = new JsonNodeExtension(JsonValue.Create(scope));
                }

                if (rule.IsPublic)
                {
                    continue;
                }

                if (rule.IsApiKey)
                {
                    operation.Security = [Requirement(document, ApiKeyScheme, csrf: false)];
                    continue;
                }

                var unsafeMethod = method != HttpMethod.Get && method != HttpMethod.Head && method != HttpMethod.Options;
                operation.Security =
                [
                    Requirement(document, SessionScheme, unsafeMethod),
                    Requirement(document, AccessTokenScheme, unsafeMethod),
                ];
                if (published is not null)
                {
                    operation.Security.Add(Requirement(document, ApiKeyScheme, csrf: false));
                }
            }
        }

        return Task.CompletedTask;
    }

    /// <summary>The <c>x-forge-access</c> value: <c>"public"</c>, <c>"session"</c> or <c>{ policy, roles }</c>.</summary>
    public static JsonNode Describe(ForgeAccess access)
    {
        ArgumentNullException.ThrowIfNull(access);
        if (access.Roles is null)
        {
            return JsonValue.Create(access.IsPublic ? "public" : access.IsApiKey ? "api-key" : "session");
        }

        var roles = new JsonArray();
        foreach (var role in access.Roles.Order(StringComparer.Ordinal))
        {
            roles.Add(role);
        }

        var policy = access.Policy.StartsWith("forge:", StringComparison.Ordinal) ? access.Policy["forge:".Length..] : access.Policy;
        return new JsonObject { ["policy"] = policy, ["roles"] = roles };
    }

    private static OpenApiSecurityRequirement Requirement(OpenApiDocument document, string scheme, bool csrf)
    {
        var requirement = new OpenApiSecurityRequirement { [new OpenApiSecuritySchemeReference(scheme, document)] = [] };
        if (csrf)
        {
            requirement[new OpenApiSecuritySchemeReference(CsrfScheme, document)] = [];
        }

        return requirement;
    }
}
