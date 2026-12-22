using Forge.Application.Common;
using Forge.Modularity;
using Forge.Modules.Biometrics.Application;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Forge.Modules.Biometrics.Endpoints;

/// <summary>TimeWatch iDMS connector, devices, member mappings and punch review (biometrics.ts).</summary>
internal static class BiometricEndpoints
{
    private const string Root = "/integrations/biometrics";
    private static readonly string[] DeviceCommands = ["sync-time", "pull-logs"];
    private static readonly string[] DeviceStatuses = ["revoked", "active"];

    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet(Root, async (HttpRequest request, BiometricConnectors useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.StateAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetBiometricState", "The branch's biometric connector (key masked) and synced devices.", ForgeAccess.Management);
        api.MapPut(Root, async (HttpRequest request, BiometricConnectors useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.UpsertAsync(token => JsonBody.ReadAsync(request, cancellationToken: token), ct).ConfigureAwait(false)))
            .Describe("UpsertBiometricConnector", "Configure the TimeWatch iDMS gateway; the API key is encrypted at rest.", ForgeAccess.Owners);

        api.MapPost($"{Root}/devices/sync", async (HttpRequest request, BiometricDevices useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.SyncAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("SyncBiometricDevices", "Refresh the branch's device list from the gateway.", ForgeAccess.Management);
        // One command endpoint per device (replaces POST …/sync-time and …/pull-logs).
        api.MapPost($"{Root}/devices/{{serial}}/commands", async (string serial, HttpRequest request, BiometricDevices useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                var command = Input.Choice(Input.Get(input, "command"), "command", DeviceCommands);
                return TypedResults.Ok(command == "sync-time"
                    ? await useCase.SyncTimeAsync(serial, ct).ConfigureAwait(false)
                    : await useCase.PullLogsAsync(serial, _ => Task.FromResult(input), ct).ConfigureAwait(false));
            })
            .Describe("RunBiometricDeviceCommand", "Send a device command: sync-time sets its clock; pull-logs uploads punch logs, optionally for a fromDate/toDate range.", ForgeAccess.Management);

        // Device credential state (replaces POST …/revoke and …/reinstate).
        api.MapPut($"{Root}/devices/{{serial}}/status", async (string serial, HttpRequest request, BiometricDevices useCase, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                var status = Input.Choice(Input.Get(input, "status"), "status", DeviceStatuses);
                return TypedResults.Ok(status == "revoked"
                    ? await useCase.RevokeAsync(serial, _ => Task.FromResult(input), ct).ConfigureAwait(false)
                    : await useCase.ReinstateAsync(serial, ct).ConfigureAwait(false));
            })
            .Describe("SetBiometricDeviceStatus", "Revoke a lost or compromised device (its punches go to review) or reinstate it (its mappings return to pending).", ForgeAccess.Owners);

        api.MapPost($"{Root}/reconcile-all", async (BiometricMappings useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ReconcileAllAsync(ct).ConfigureAwait(false)))
            .Describe("ReconcileAllBiometricMappings", "Push every mapping's current access window to its device (250 per run).", ForgeAccess.Management);
        api.MapGet($"{Root}/commands", async (HttpRequest request, BiometricDevices useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.CommandsAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListBiometricCommands", "The gateway's pending or executed device command queue.", ForgeAccess.Management);

        api.MapGet($"{Root}/mappings", async (HttpRequest request, BiometricMappings useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListBiometricMappings", "Member-to-device-user mappings with sync status.", ForgeAccess.Management);
        api.MapPost($"{Root}/mappings", async (HttpRequest request, BiometricMappings useCase, CancellationToken ct) =>
            {
                var enrolled = await useCase.EnrollAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false);
                return TypedResults.Created($"{ApiPaths.Prefix}{Root}/mappings/{enrolled.Mapping.Id}", enrolled);
            })
            .Describe("CreateBiometricMapping", "Enroll a member on a device and push their access window.", ForgeAccess.Management);
        api.MapDelete($"{Root}/mappings/{{id}}", async (string id, HttpRequest request, BiometricMappings useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.RemoveAsync(id, request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("DeleteBiometricMapping", "Remove a mapping and its device user (force skips the device call).", ForgeAccess.Management);
        api.MapPost($"{Root}/mappings/{{id}}/resync", async (string id, BiometricMappings useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ResyncAsync(id, ct).ConfigureAwait(false)))
            .Describe("ResyncBiometricMapping", "Push one mapping's current access window to its device.", ForgeAccess.Management);
        api.MapPost($"{Root}/device-users", async (HttpRequest request, BiometricDevices useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.DeviceUsersAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false)))
            .Describe("LookupBiometricDeviceUsers", "Inspect the users stored on a device (face templates are not returned).", ForgeAccess.Management);

        api.MapGet($"{Root}/punches", async (HttpRequest request, BiometricPunches useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListBiometricPunches", "Ingested punches, newest first; status needs_review lists those awaiting a decision.", ForgeAccess.Desk);
        api.MapPost($"{Root}/punches/ingest", async (HttpRequest request, BiometricPunches useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.IngestAsync(token => JsonBody.ReadAsync(request, cancellationToken: token), ct).ConfigureAwait(false)))
            .Describe("IngestBiometricPunches", "Fetch punches from the gateway, classify them and admit eligible members.", ForgeAccess.Management);
        api.MapPost($"{Root}/punches/{{id}}/resolve", async Task<Results<Ok<BiometricPunchResolved>, Ok<BiometricPunchDismissed>>> (
                string id, HttpRequest request, BiometricPunches useCase, CancellationToken ct) =>
                await useCase.ResolveAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false) switch
                {
                    BiometricPunchResolved resolved => TypedResults.Ok(resolved),
                    var other => TypedResults.Ok((BiometricPunchDismissed)other),
                })
            .Describe("ResolveBiometricPunch", "Admit (with an optional mapping or management override) or dismiss a punch under review.", ForgeAccess.Desk);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Biometrics").WithSummary(summary);
}
