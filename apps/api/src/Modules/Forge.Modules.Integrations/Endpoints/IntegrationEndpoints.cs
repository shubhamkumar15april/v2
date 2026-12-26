using Forge.Modularity;
using Forge.Modules.Integrations.Application;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Forge.Modules.Integrations.Endpoints;

/// <summary>Provider connectors, messaging consent and reminders, and payment webhooks (integrations.ts).</summary>
internal static class IntegrationEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/integrations/providers", async (HttpRequest request, Providers useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListProviders", "Connectors for the branch (secrets masked), with the newest reminders and payment webhook events.", ForgeAccess.Management);
        api.MapPut("/integrations/providers/{category}", async (string category, HttpRequest request, Providers useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.UpsertAsync(category, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false)))
            .Describe("UpsertProvider", "Configure a provider connector; secrets are encrypted at rest.", ForgeAccess.Owners);

        api.MapPut("/members/{id}/messaging-consent", async (string id, HttpRequest request, MessagingConsents useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.UpdateAsync(id, token => JsonBody.ReadAsync(request, cancellationToken: token), ct).ConfigureAwait(false)))
            .Describe("UpdateMemberMessagingConsent", "Record a member's messaging opt-ins.", ForgeAccess.Desk);

        api.MapPost("/integrations/reminders", async Task<Results<Created<ReminderQueued>, Ok<ReminderDeduplicated>>> (
                HttpRequest request, Reminders useCase, CancellationToken ct) =>
                await useCase.EnqueueAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false) switch
                {
                    ReminderQueued queued => TypedResults.Created($"{ApiPaths.Prefix}/integrations/reminders", queued),
                    var other => TypedResults.Ok((ReminderDeduplicated)other),
                })
            .Describe("EnqueueReminder", "Queue a reminder; members who have not opted in are recorded as skipped.", ForgeAccess.Desk);
        api.MapPost("/integrations/reminders/dispatch", async (Reminders useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.DispatchAsync(ct).ConfigureAwait(false)))
            .Describe("DispatchDueReminders", "Send due reminders through the signed messaging relay (25 per call).", ForgeAccess.Management);

        api.MapPost("/invoices/{id}/online-payment", async (string id, HttpRequest request, OnlinePayments useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ExecuteAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false)))
            .Describe("OnlinePayment", "Start, check or stop an online payment of an invoice.", ForgeAccess.Payers);
        api.MapPost("/webhooks/payments/{branchId}", async Task<Results<Ok<WebhookProcessed>, Ok<WebhookDuplicate>>> (
                string branchId, HttpRequest request, PaymentWebhooks useCase, CancellationToken ct) =>
                await useCase.ReceiveAsync(
                        branchId,
                        token => JsonBody.ReadTextAsync(request, cancellationToken: token),
                        name => request.Headers.TryGetValue(name, out var value) ? value.ToString() : null,
                        ct)
                    .ConfigureAwait(false) switch
                {
                    WebhookProcessed processed => TypedResults.Ok(processed),
                    var other => TypedResults.Ok((WebhookDuplicate)other),
                })
            .Describe("ReceivePaymentWebhook", "Signed payment provider webhook; captured payments are matched to open invoices.", ForgeAccess.Public);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Integrations").WithSummary(summary);
}
