using Forge.Application.Common;
using Forge.Modularity;
using Forge.Modules.Identity.Application;

namespace Forge.Modules.Identity.Endpoints;

/// <summary>HTTP surface for setup, sign-in, sessions, MFA and account management.</summary>
internal static class IdentityEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        MapSessions(api);
        MapMfa(api);
        MapAccounts(api);
        MapApiKeys(api);
        AccessEndpoints.Map(api);
    }

    private static void MapSessions(RouteGroupBuilder api)
    {
        api.MapPost("/setup", async (HttpRequest request, Sessions sessions, CancellationToken ct) =>
                TypedResults.Created(
                    $"{ApiPaths.Prefix}/settings",
                    await sessions.SetupAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("CompleteSetup", "Create the first branch and Owner with a one-time setup token.", ForgeAccess.Public)
            .Produces<SetupCompleted>(StatusCodes.Status201Created);

        api.MapGet("/session", async (Sessions sessions, CancellationToken ct) => TypedResults.Ok(await sessions.CurrentAsync(ct).ConfigureAwait(false)))
            .Describe("GetSession", "Whether Forge is set up, the signed-in user, their two-step sign-in, active branch and a CSRF token.", ForgeAccess.Public);

        api.MapPost("/auth/login", async (HttpRequest request, Sessions sessions, CancellationToken ct) =>
                TypedResults.Ok(await sessions.LoginAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("Login", "Sign in with email and password; may return an MFA challenge.", ForgeAccess.Public);

        api.MapPost("/auth/logout", async (HttpRequest request, Sessions sessions, CancellationToken ct) =>
                TypedResults.Ok(await sessions.LogoutAsync(await JsonBody.ReadOrEmptyAsync(request, ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("Logout", "Sign out of this device, or everywhere.", ForgeAccess.Session);

        api.MapPost("/auth/change-password", async (HttpRequest request, Sessions sessions, CancellationToken ct) =>
                TypedResults.Ok(
                    await sessions.ChangePasswordAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("ChangePassword", "Change the signed-in user's password and sign out everywhere.", ForgeAccess.Session);

        api.MapPost("/auth/switch-branch", async (HttpRequest request, Sessions sessions, CancellationToken ct) =>
                TypedResults.Ok(
                    await sessions.SwitchBranchAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("SwitchBranch", "Make another assigned branch the session's active branch.", ForgeAccess.Session);
    }

    private static void MapMfa(RouteGroupBuilder api)
    {
        api.MapPost("/auth/mfa/setup", async (HttpRequest request, Mfa mfa, CancellationToken ct) =>
                TypedResults.Ok(await mfa.SetupAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("SetupMfa", "Start TOTP enrolment (own password required).", ForgeAccess.Management);

        api.MapPost("/auth/mfa/verify", async (HttpRequest request, Mfa mfa, CancellationToken ct) =>
                TypedResults.Ok(await mfa.VerifyAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("VerifyAndEnableMfa", "Confirm the first TOTP code, enable MFA and return recovery codes.", ForgeAccess.Management);

        api.MapPost("/auth/mfa/disable", async (HttpRequest request, Mfa mfa, CancellationToken ct) =>
                TypedResults.Ok(await mfa.DisableAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("DisableMfa", "Turn off one's own MFA (own password and code required).", ForgeAccess.Management);

        api.MapPost("/auth/mfa/recovery-codes", async (HttpRequest request, Mfa mfa, CancellationToken ct) =>
                TypedResults.Ok(await mfa.ReplaceRecoveryCodesAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("ReplaceMfaRecoveryCodes", "Replace one's own recovery codes (own password and code required).", ForgeAccess.Management);

        api.MapPost("/auth/mfa/challenge", async (HttpRequest request, Mfa mfa, CancellationToken ct) =>
                TypedResults.Ok(await mfa.ChallengeAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("CompleteMfaChallenge", "Finish a sign-in with a TOTP or recovery code.", ForgeAccess.Public);

        api.MapPost("/users/{id}/mfa-reset", async (string id, HttpRequest request, Mfa mfa, CancellationToken ct) =>
                TypedResults.Ok(await mfa.ResetAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("ResetUserMfa", "Clear another user's MFA (Owner step-up required).", ForgeAccess.Owners);
    }

    private static void MapAccounts(RouteGroupBuilder api)
    {
        api.MapGet("/users", async (HttpRequest request, Accounts accounts, CancellationToken ct) =>
                TypedResults.Ok(await accounts.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListUsers", "Accounts in the branch (Owners may pass scope=all).", ForgeAccess.Management);

        api.MapPost("/users", async (HttpRequest request, Accounts accounts, CancellationToken ct) =>
            {
                var created = await accounts.CreateAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}/users/{created.User.Id}", created);
            })
            .Describe("CreateUser", "Create an account with a temporary password.", ForgeAccess.Management)
            .Produces<UserCreated>(StatusCodes.Status201Created);

        api.MapPut("/users/{id}/branches", async (string id, HttpContext http, Accounts accounts, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var changed = await accounts.ChangeBranchesAsync(id, input, http.Request.IfMatch(), ct).ConfigureAwait(false);
                http.Response.SetVersion(changed.Version);
                return TypedResults.Ok(changed);
            })
            .Describe("UpdateUserBranches", "Replace an account's branch assignments (requires If-Match).", ForgeAccess.Owners);

        api.MapPatch("/users/{id}", async (string id, HttpContext http, Accounts accounts, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                var updated = await accounts.UpdateAsync(id, input, http.Request.IfMatch(), ct).ConfigureAwait(false);
                http.Response.SetVersion(updated.Version);
                return TypedResults.Ok(updated);
            })
            .Describe("UpdateUser", "Rename an account, change its role, or enable or disable it (requires If-Match).", ForgeAccess.Management);

        api.MapPost("/users/{id}/reset-password", async (string id, HttpRequest request, Accounts accounts, CancellationToken ct) =>
                TypedResults.Ok(await accounts.ResetPasswordAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("ResetUserPassword", "Issue a temporary password and revoke the account's sessions (own password required).", ForgeAccess.Management);

        api.MapGet("/users/{id}/sessions", async (string id, Accounts accounts, CancellationToken ct) =>
                TypedResults.Ok(await accounts.SessionsAsync(id, ct).ConfigureAwait(false)))
            .Describe("ListUserSessions", "An account's active sessions.", ForgeAccess.Owners);

        api.MapPost("/users/{id}/sessions/{sessionId}/revoke", async (string id, string sessionId, Accounts accounts, CancellationToken ct) =>
                TypedResults.Ok(await accounts.RevokeSessionAsync(id, sessionId, ct).ConfigureAwait(false)))
            .Describe("RevokeUserSession", "Revoke one of an account's sessions.", ForgeAccess.Owners);
    }

    private static void MapApiKeys(RouteGroupBuilder api)
    {
        api.MapGet("/api-keys", async (HttpRequest request, ApiKeys keys, CancellationToken ct) =>
                TypedResults.Ok(await keys.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListApiKeys", "The branch's API keys with their use, and the scopes a key can be given.", ForgeAccess.Owners);

        api.MapPost("/api-keys", async (HttpRequest request, ApiKeys keys, CancellationToken ct) =>
                TypedResults.Created(
                    $"{ApiPaths.Prefix}/api-keys",
                    await keys.CreateAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("CreateApiKey", "Create an API key for this branch; the key is shown once (own password required).", ForgeAccess.Owners)
            .Produces<ApiKeyIssued>(StatusCodes.Status201Created);

        api.MapGet("/api-keys/current", (HttpRequest request, ApiKeys keys) => TypedResults.Ok(keys.Current(request.QueryValues())))
            .Describe("GetCurrentApiKey", "The calling API key: its branch, scopes, limits and requests today.", ForgeAccess.ApiKey)
            .WithPublicApi(scope: null);

        api.MapPost("/api-keys/{id}/rotate", async (string id, HttpRequest request, ApiKeys keys, CancellationToken ct) =>
                TypedResults.Ok(await keys.RotateAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("RotateApiKey", "Replace an API key; the old one can keep working for up to 72 hours (own password required).", ForgeAccess.Owners);

        api.MapDelete("/api-keys/{id}", async (string id, ApiKeys keys, CancellationToken ct) => TypedResults.Ok(await keys.RevokeAsync(id, ct).ConfigureAwait(false)))
            .Describe("RevokeApiKey", "Stop an API key at once.", ForgeAccess.Owners);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Identity").WithSummary(summary);
}
