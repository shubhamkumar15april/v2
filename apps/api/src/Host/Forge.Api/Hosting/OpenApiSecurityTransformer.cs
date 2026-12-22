using System.Text.Json.Nodes;
using Forge.Infrastructure.Security;
using Forge.Modularity;
using Microsoft.AspNetCore.OpenApi;
using Microsoft.OpenApi;

namespace Forge.Api.Hosting;

/// <summary>
/// Documents how every operation is protected, from the same <see cref="ForgeAccess"/> metadata the pipeline enforces:
/// <c>components.securitySchemes</c> (session cookie, access-token cookie, CSRF header), a per-operation
/// <c>security</c> requirement (CSRF added for unsafe methods) and <c>x-forge-access</c> (<c>public</c>, <c>session</c>
/// or the policy and its roles). ContractDiffTests and the BFF contract test hold both backends to it.
/// </summary>
internal static class OpenApiSecurityTransformer
{
    public const string AccessExtension = "x-forge-access";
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
            Description = "Opaque session token (HttpOnly, Secure, SameSite=Strict); rotated on sign-in, branch switch and privilege change.",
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

        var access = new Dictionary<string, ForgeAccess>(StringComparer.OrdinalIgnoreCase);
        foreach (var description in context.DescriptionGroups.SelectMany(g => g.Items))
        {
            if (description.ActionDescriptor.EndpointMetadata.OfType<ForgeAccess>().LastOrDefault() is { } found && description.HttpMethod is { } verb)
            {
                access[$"{verb} /{description.RelativePath}"] = found;
            }
        }

        foreach (var (path, item) in document.Paths)
        {
            foreach (var (method, operation) in item.Operations ?? [])
            {
                if (!access.TryGetValue($"{method.Method} {path}", out var rule))
                {
                    continue;
                }

                operation.Extensions ??= new Dictionary<string, IOpenApiExtension>();
                operation.Extensions[AccessExtension] = new JsonNodeExtension(Describe(rule));
                if (rule.IsPublic)
                {
                    continue;
                }

                var unsafeMethod = method != HttpMethod.Get && method != HttpMethod.Head && method != HttpMethod.Options;
                operation.Security =
                [
                    Requirement(document, SessionScheme, unsafeMethod),
                    Requirement(document, AccessTokenScheme, unsafeMethod),
                ];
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
            return JsonValue.Create(access.IsPublic ? "public" : "session");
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
