using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modularity;
using Forge.Modules.Identity.Application;
using Microsoft.Extensions.DependencyInjection;

namespace Forge.Modules.Identity.Endpoints;

/// <summary>HTTP surface for email codes, My Account, the organization, its role assignments and invitations.</summary>
internal static class AccessEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        MapEmailCodes(api);
        MapOwnAccount(api);
        MapOrganization(api);
        MapInvitations(api);
        MapApprovals(api);
    }

    private static void MapEmailCodes(RouteGroupBuilder api)
    {
        api.MapPost("/auth/otp", (HttpContext http, EmailCodes codes, CancellationToken ct) => RequestCodeAsync(http, codes, EmailCodeUse.SignIn, ct))
            .Describe("RequestSignInCode", "Email a sign-in code. The answer is the same whether or not there is an account.", ForgeAccess.Public);

        api.MapPost("/auth/otp/verify", async (HttpRequest request, EmailCodes codes, CancellationToken ct) =>
                TypedResults.Ok(await codes.SignInAsync(await BodyAsync(request, ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("SignInWithCode", "Sign in with a code from an email; may return an MFA challenge.", ForgeAccess.Public);

        api.MapPost("/auth/recovery", (HttpContext http, EmailCodes codes, CancellationToken ct) => RequestCodeAsync(http, codes, EmailCodeUse.Recovery, ct))
            .Describe("RequestPasswordRecovery", "Email a code for choosing a new password. The answer is the same whether or not there is an account.", ForgeAccess.Public);

        api.MapPost("/auth/recovery/confirm", async (HttpRequest request, EmailCodes codes, CancellationToken ct) =>
                TypedResults.Ok(await codes.RecoverAsync(await BodyAsync(request, ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("RecoverPassword", "Choose a new password with a code from an email. Ends every session and signs nobody in.", ForgeAccess.Public);

        api.MapPost("/me/email-verification", async (EmailCodes codes, CancellationToken ct) =>
                TypedResults.Ok(await codes.RequestVerificationAsync(ct).ConfigureAwait(false)))
            .Describe("RequestEmailVerification", "Email the signed-in person a code that proves their address.", ForgeAccess.Session);

        api.MapPost("/me/email-verification/confirm", async (HttpRequest request, EmailCodes codes, CancellationToken ct) =>
                TypedResults.Ok(await codes.ConfirmVerificationAsync(await BodyAsync(request, ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("ConfirmEmailVerification", "Confirm one's own email address with the code sent to it.", ForgeAccess.Session);
    }

    private static void MapOwnAccount(RouteGroupBuilder api)
    {
        api.MapGet("/me/account", async (HttpContext http, OwnAccount account, CancellationToken ct) =>
            {
                var view = await account.ReadAsync(http.Request.QueryValues(), ct).ConfigureAwait(false);
                http.Response.SetVersion(view.Version);
                return TypedResults.Ok(view);
            })
            .Describe("GetOwnAccount", "The signed-in person's own account: name, email, two-step sign-in, roles and sessions.", ForgeAccess.Session);

        api.MapPatch("/me/account", async (HttpContext http, OwnAccount account, CancellationToken ct) =>
            {
                var updated = await account.UpdateAsync(await BodyAsync(http.Request, ct).ConfigureAwait(false), http.Request.IfMatch(), ct).ConfigureAwait(false);
                http.Response.SetVersion(updated.Version);
                return TypedResults.Ok(updated);
            })
            .Describe("UpdateOwnAccount", "Change one's own name (requires If-Match).", ForgeAccess.Session);

        api.MapPost("/me/sessions/{id}/revoke", async (string id, OwnAccount account, CancellationToken ct) =>
                TypedResults.Ok(await account.EndSessionAsync(id, ct).ConfigureAwait(false)))
            .Describe("RevokeOwnSession", "Sign one's own account out of another device.", ForgeAccess.Session);
    }

    private static void MapOrganization(RouteGroupBuilder api)
    {
        api.MapGet("/organization", async (HttpContext http, RoleAssignmentDesk desk, CancellationToken ct) =>
            {
                var view = await desk.ReadAsync(http.Request.QueryValues(), ct).ConfigureAwait(false);
                http.Response.SetVersion(view.Version);
                return TypedResults.Ok(view);
            })
            .Describe("GetOrganization", "The organization, its branches, and the roles the caller may give in them.", ForgeAccess.Management, "Organization");

        api.MapPatch("/organization", async (HttpContext http, RoleAssignmentDesk desk, CancellationToken ct) =>
            {
                var changed = await desk.ChangeAsync(await BodyAsync(http.Request, ct).ConfigureAwait(false), http.Request.IfMatch(), ct).ConfigureAwait(false);
                http.Response.SetVersion(changed.Version);
                return TypedResults.Ok(changed);
            })
            .Describe("RenameOrganization", "Rename the organization (requires If-Match).", ForgeAccess.Owners, "Organization");

        api.MapGet("/role-assignments", async (HttpRequest request, RoleAssignmentDesk desk, CancellationToken ct) =>
                TypedResults.Ok(await desk.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListRoleAssignments", "Who holds which role, in the branches the caller manages.", ForgeAccess.Management, "Organization");

        api.MapPost("/role-assignments", async (HttpContext http, RoleAssignmentDesk desk, CancellationToken ct) =>
            {
                var (assigned, waiting) = await desk.AssignAsync(await BodyAsync(http.Request, ct).ConfigureAwait(false), ct).ConfigureAwait(false);
                return assigned is null ? Waits(waiting) : Results.Created($"{ApiPaths.Prefix}/role-assignments/{assigned.Id}", assigned);
            })
            .Describe("CreateRoleAssignment", "Give somebody in the organization a role (own password required).", ForgeAccess.Management, "Organization")
            .Produces<AssignmentView>(StatusCodes.Status201Created)
            .Produces<ApprovalRequested>(StatusCodes.Status202Accepted);

        api.MapPatch("/role-assignments/{id}", async (string id, HttpContext http, RoleAssignmentDesk desk, CancellationToken ct) =>
            {
                var changed = await desk.ChangeAsync(id, await BodyAsync(http.Request, ct).ConfigureAwait(false), http.Request.IfMatch(), ct)
                    .ConfigureAwait(false);
                http.Response.SetVersion(changed.Version);
                return TypedResults.Ok(changed);
            })
            .Describe("ChangeRolePermissions", "Switch permissions of one person's role on or off (requires If-Match).", ForgeAccess.Owners, "Organization");

        api.MapPost("/role-assignments/{id}/revoke", async (string id, HttpRequest request, RoleAssignmentDesk desk, CancellationToken ct) =>
                TypedResults.Ok(await desk.EndAsync(id, await BodyAsync(request, ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("RevokeRoleAssignment", "Take a role away (own password required).", ForgeAccess.Management, "Organization");
    }

    private static IResult Waits(Approval? waiting) => Results.Json(new ApprovalRequested(waiting!), statusCode: StatusCodes.Status202Accepted);

    private static void MapApprovals(RouteGroupBuilder api)
    {
        api.MapGet("/approvals", async (HttpRequest request, ApprovalDesk desk, CancellationToken ct) =>
                TypedResults.Ok(await desk.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe(
                "ListApprovals", "What waits for a second person in this branch and the whole organization: what the caller may approve, and what they asked for.",
                ForgeAccess.Management, "Organization");

        api.MapPost("/approvals/{id}/decision", async (string id, HttpRequest request, ApprovalDesk desk, CancellationToken ct) =>
                TypedResults.Ok(await desk.DecideAsync(id, await BodyAsync(request, ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe(
                "DecideApproval", "Approve or decline what waits for a second person. Refunds are decided at /refund-requests/{id}/decision.",
                ForgeAccess.Management, "Organization");
    }

    private static void MapInvitations(RouteGroupBuilder api)
    {
        api.MapGet("/invitations", async (HttpRequest request, Invitations invitations, CancellationToken ct) =>
                TypedResults.Ok(await invitations.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListInvitations", "Invitations to a role, newest first.", ForgeAccess.Management, "Organization");

        api.MapPost("/invitations", async (HttpRequest request, Invitations invitations, CancellationToken ct) =>
            {
                var (created, waiting) = await invitations.CreateAsync(await BodyAsync(request, ct).ConfigureAwait(false), ct).ConfigureAwait(false);
                return created is null ? Waits(waiting) : Results.Created($"{ApiPaths.Prefix}/invitations/{created.Invitation.Id}", created);
            })
            .Describe("CreateInvitation", "Invite somebody to a role; the link's token is shown once (own password required).", ForgeAccess.Management, "Organization")
            .Produces<InvitationCreated>(StatusCodes.Status201Created)
            .Produces<ApprovalRequested>(StatusCodes.Status202Accepted);

        api.MapPost("/invitations/{id}/revoke", async (string id, Invitations invitations, CancellationToken ct) =>
                TypedResults.Ok(await invitations.WithdrawAsync(id, ct).ConfigureAwait(false)))
            .Describe("RevokeInvitation", "Withdraw an invitation that has not been used.", ForgeAccess.Management, "Organization");

        api.MapPost("/auth/invitations/lookup", async (HttpRequest request, Invitations invitations, CancellationToken ct) =>
                TypedResults.Ok(await invitations.LookUpAsync(await BodyAsync(request, ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("LookUpInvitation", "What an invitation is for, by the token in its link.", ForgeAccess.Public);

        api.MapPost("/auth/invitations/accept", async (HttpRequest request, Invitations invitations, CancellationToken ct) =>
                TypedResults.Ok(await invitations.AcceptAsync(await BodyAsync(request, ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("AcceptInvitation", "Use an invitation: a new account, or an existing one with its password. Signs nobody in.", ForgeAccess.Public);
    }

    private static Task<System.Text.Json.JsonElement> BodyAsync(HttpRequest request, CancellationToken ct) => JsonBody.ReadAsync(request, cancellationToken: ct);

    /// <summary>The code is sent after the answer has left, in a scope of its own, so its time tells nobody whether there is an account.</summary>
    private static async Task<Microsoft.AspNetCore.Http.HttpResults.Ok<EmailCodeRequested>> RequestCodeAsync(
        HttpContext http, EmailCodes codes, EmailCodeUse use, CancellationToken ct)
    {
        var email = await codes.AcceptRequestAsync(await BodyAsync(http.Request, ct).ConfigureAwait(false), use, ct).ConfigureAwait(false);
        var scopes = http.RequestServices.GetRequiredService<IServiceScopeFactory>();
        http.Response.OnCompleted(async () =>
        {
            var scope = scopes.CreateAsyncScope();
            await using (scope.ConfigureAwait(false))
            {
                await scope.ServiceProvider.GetRequiredService<IDataScope>().LimitToAsync(DataScope.SignIn, CancellationToken.None).ConfigureAwait(false);
                await scope.ServiceProvider.GetRequiredService<EmailCodes>().SendAsync(email, use, CancellationToken.None).ConfigureAwait(false);
            }
        });
        return TypedResults.Ok(new EmailCodeRequested(true));
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access, string tag = "Identity") =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags(tag).WithSummary(summary);
}
