using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Forge.IntegrationTests.Api.Contract;

/// <summary>
/// API protection checks that run against the real host and its generated OpenAPI document (OWASP API Top 10:
/// API1/API5 broken object and function level authorization, API3 excessive data exposure, API8 misconfiguration):
/// deny by default, every operation declares its access, the public surface equals the reviewed list in
/// <c>tests/security/src/public-operations.ts</c>, and no response schema gains a secret-like field without review.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed partial class ApiSecurityContractTests(ApiDatabase database)
{
    private static readonly string[] Methods = ["get", "post", "put", "patch", "delete"];

    /// <summary>
    /// Response fields whose names look secret but were reviewed: CSRF tokens and one-time values the caller needs,
    /// flags, masks and signatures that are not secrets. Adding one here is a security decision (CODEOWNERS).
    /// </summary>
    private static readonly HashSet<string> ReviewedSecretLikeFields = new(StringComparer.Ordinal)
    {
        "PasswordChangedDto.csrfToken", "LoginResultDto.csrfToken", "LoggedOutDto.csrfToken", "IssuedSessionDto.csrfToken",
        "MfaEnabledDto.csrfToken", "MfaDisabledDto.csrfToken", "SessionResponseDto.csrfToken", // double-submit token, useless without the HttpOnly cookie
        "LoginResultDto.mfaChallengeToken", // short-lived, single-use second-step token
        "LoginResultDto.mustChangePassword", "IssuedSessionDto.mustChangePassword", "SessionResponseDto.mustChangePassword",
        "UserListItemDto.mustChangePassword", "CreatedUserDto.mustChangePassword", "UserPasswordResetDto.mustChangePassword", // flags
        "MfaSetupDto.secretBase32", "MfaSetupDto.otpauthUri", // shown once during enrolment to the account owner only
        "UserCreatedDto.temporaryPassword", "UserPasswordResetDto.temporaryPassword", // one-time, forced change at first sign-in
        // A date, not a secret: until when that one-time password works. Only for those who manage accounts.
        "UserCreatedDto.temporaryPasswordExpiresAt", "UserPasswordResetDto.temporaryPasswordExpiresAt", "UserListItemDto.temporaryPasswordExpiresAt",
        "BiometricConnectorDto.apiKeyMask", "ProviderConnectorDto.secretMask", "ProviderConnectorDto.keySecretMask", "MediaLibraryDto.apiKeyMask", "MediaLibraryDto.tokenKeyMask", // masked
        "PaymentWebhookEventDto.signatureVerified", // flag
        "ApiKeyIssuedDto.secret", // the new API key, shown this once to the Owner who made it
        "InvitationCreatedDto.token", // the single-use, expiring token of an invitation link, shown this once to whoever sends it
        "MediaUploadTicketDto.signature", // expiring TUS upload signature for one video
        "PrivacyExportDto.token", // expiring, single-use export download token
    };

    [GeneratedRegex("password|secret|hash|apikey|api_key|privatekey|private_key|token|otp|seed|salt|signature", RegexOptions.IgnoreCase)]
    private static partial Regex SecretLike();

    [GeneratedRegex("""method:\s*"(?<method>[A-Z]+)",\s*path:\s*"(?<path>[^"]+)""")]
    private static partial Regex PublicEntry();

    private async Task<JsonElement> GeneratedAsync()
    {
        await using var factory = new ForgeApiFactory(database.RuntimeConnection, settings: new Dictionary<string, string>
        {
            ["Forge:Migration:Modules:Probe"] = "false",
        });
        using var client = factory.CreateApiClient();
        return JsonDocument.Parse(await client.GetStringAsync("/openapi/v1.json")).RootElement.Clone();
    }

    private static IEnumerable<(string Id, JsonElement Operation)> Operations(JsonElement document) =>
        from path in document.GetProperty("paths").EnumerateObject()
        where path.Name.StartsWith("/api/v1/", StringComparison.Ordinal)
        from method in Methods
        where path.Value.TryGetProperty(method, out _)
        select ($"{method.ToUpperInvariant()} {path.Name}", path.Value.GetProperty(method));

    private static string RepoFile(string relative)
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, relative);
            if (File.Exists(candidate))
            {
                return candidate;
            }
        }

        throw new FileNotFoundException(relative);
    }

    [Fact]
    public async Task Endpoints_mapped_without_an_access_declaration_are_denied()
    {
        var session = await database.SeedSessionAsync();
        await using var factory = new ForgeApiFactory(database.RuntimeConnection);
        using var client = factory.CreateApiClient();

        using var anonymous = await client.GetAsync("/api/v1/probe/unguarded");
        anonymous.StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/v1/probe/unguarded").WithSession(session.RawToken);
        using var owner = await client.SendAsync(request);
        owner.StatusCode.Should().Be(HttpStatusCode.Forbidden);
        (await owner.Content.ReadAsStringAsync()).Should().NotContain("leaked");
    }

    [Theory]
    [InlineData("TRACE")]
    [InlineData("TRACK")]
    [InlineData("OPTIONS")]
    [InlineData("PROPFIND")]
    public async Task Unsupported_methods_are_refused_before_routing(string method)
    {
        await using var factory = new ForgeApiFactory(database.RuntimeConnection);
        using var client = factory.CreateApiClient();
        using var request = new HttpRequestMessage(new HttpMethod(method), "/api/v1/health");
        using var response = await client.SendAsync(request);
        response.StatusCode.Should().Be(HttpStatusCode.MethodNotAllowed);
        response.Content.Headers.Allow.Should().BeEquivalentTo(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
        response.Headers.Contains("Access-Control-Allow-Origin").Should().BeFalse();
    }

    [Fact]
    public async Task Every_operation_declares_its_access_and_protected_ones_document_their_credentials()
    {
        var failures = new List<string>();
        foreach (var (id, op) in Operations(await GeneratedAsync()))
        {
            if (!op.TryGetProperty("x-forge-access", out var access))
            {
                failures.Add($"{id}: no x-forge-access (missing .WithForgeAccess)");
                continue;
            }

            if (access.ValueKind == JsonValueKind.Object && access.GetProperty("policy").GetString() == "deny")
            {
                failures.Add($"{id}: denied by default (missing .WithForgeAccess)");
            }

            var isPublic = access.ValueKind == JsonValueKind.String && access.GetString() == "public";
            if (!isPublic && !op.TryGetProperty("security", out _))
            {
                failures.Add($"{id}: protected but documents no security requirement");
            }

            if (!op.TryGetProperty("tags", out var tags) || tags.GetArrayLength() != 1)
            {
                failures.Add($"{id}: needs exactly one module tag");
            }
        }

        failures.Should().BeEmpty();
    }

    [Fact]
    public async Task Public_operations_equal_the_reviewed_list()
    {
        var reviewed = PublicEntry().Matches(await File.ReadAllTextAsync(RepoFile("tests/security/src/public-operations.ts")))
            .Select(m => $"{m.Groups["method"].Value} {m.Groups["path"].Value}")
            .Order(StringComparer.Ordinal)
            .ToArray();
        var served = Operations(await GeneratedAsync())
            .Where(o => o.Operation.TryGetProperty("x-forge-access", out var a) && a.ValueKind == JsonValueKind.String && a.GetString() == "public")
            .Select(o => o.Id)
            .Order(StringComparer.Ordinal)
            .ToArray();

        reviewed.Should().NotBeEmpty();
        served.Should().Equal(reviewed);
    }

    [Fact]
    public async Task Response_schemas_expose_no_unreviewed_secret_like_fields()
    {
        var document = await GeneratedAsync();
        var schemas = document.GetProperty("components").GetProperty("schemas");
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var pending = new Stack<JsonElement>();
        foreach (var (_, op) in Operations(document))
        {
            foreach (var response in op.GetProperty("responses").EnumerateObject().Where(r => r.Name.StartsWith('2')))
            {
                pending.Push(response.Value);
            }
        }

        var findings = new List<string>();
        while (pending.Count > 0)
        {
            var node = pending.Pop();
            if (node.ValueKind == JsonValueKind.Array)
            {
                foreach (var child in node.EnumerateArray())
                {
                    pending.Push(child);
                }

                continue;
            }

            if (node.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            foreach (var member in node.EnumerateObject())
            {
                if (member.Name == "$ref" && member.Value.GetString() is { } reference && reference.StartsWith("#/components/schemas/", StringComparison.Ordinal))
                {
                    var name = reference["#/components/schemas/".Length..];
                    if (seen.Add(name) && schemas.TryGetProperty(name, out var schema))
                    {
                        if (schema.TryGetProperty("properties", out var properties))
                        {
                            findings.AddRange(properties.EnumerateObject()
                                .Select(p => $"{name}.{p.Name}")
                                .Where(field => SecretLike().IsMatch(field[(field.IndexOf('.', StringComparison.Ordinal) + 1)..]) && !ReviewedSecretLikeFields.Contains(field)));
                        }

                        pending.Push(schema);
                    }
                }
                else
                {
                    pending.Push(member.Value);
                }
            }
        }

        findings.Should().BeEmpty("secret-like response fields need a security review before they ship");
    }
}
