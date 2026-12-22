using Forge.Modularity;
using Forge.Modules.Integrations.Application;
using Microsoft.AspNetCore.Http.HttpResults;

namespace Forge.Modules.Integrations.Endpoints;

/// <summary>Provider connectors, messaging consent and reminders, payment webhooks and the accounting export (integrations.ts).</summary>
internal static class IntegrationEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/integrations/providers", async (HttpRequest request, Providers useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListProviders", "Payment, messaging and accounting connectors for the branch (secrets masked).", ForgeAccess.Management);
        api.MapPut("/integrations/providers/{category}", async (string category, HttpRequest request, Providers useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.UpsertAsync(category, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false)))
            .Describe("UpsertProvider", "Configure a provider connector; secrets are encrypted at rest.", ForgeAccess.Owners);

        api.MapGet("/members/{id}/messaging-consent", async (string id, HttpRequest request, MessagingConsents useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.GetAsync(id, request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetMemberMessagingConsent", "A member's SMS, WhatsApp and email opt-ins.", ForgeAccess.Staff);
        api.MapPut("/members/{id}/messaging-consent", async (string id, HttpRequest request, MessagingConsents useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.UpdateAsync(id, token => JsonBody.ReadAsync(request, cancellationToken: token), ct).ConfigureAwait(false)))
            .Describe("UpdateMemberMessagingConsent", "Record a member's messaging opt-ins.", ForgeAccess.Desk);

        api.MapGet("/integrations/reminders", async (HttpRequest request, Reminders useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListReminders", "Reminder jobs, newest first.", ForgeAccess.Desk);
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
        api.MapGet("/integrations/payments/webhooks", async (HttpRequest request, PaymentWebhooks useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListPaymentWebhooks", "Received payment webhook events and their reconciliation status.", ForgeAccess.Management);
        api.MapGet("/integrations/accounting/export", async (HttpRequest request, AccountingExports useCase, CancellationToken ct) =>
            {
                var export = await useCase.ExecuteAsync(request.QueryValues(), ct).ConfigureAwait(false);
                return CsvDownload.Create(export.FileName, export.Rows);
            })
            .Describe("ExportAccountingJournal", "Download the receipts and expenses journal as CSV.", ForgeAccess.Owners)
            .Produces(StatusCodes.Status200OK, contentType: "text/csv");
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Integrations").WithSummary(summary);
}
