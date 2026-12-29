using Forge.Application.Abstractions;
using Forge.Modularity;
using Forge.Modules.Billing.Application.CashDesk;
using Forge.Modules.Billing.Application.Ledger;
using Forge.Modules.Billing.Application.Reconciliation;
using Forge.Modules.Billing.Application.Reminders;
using Forge.Modules.Billing.Application.Sales;

namespace Forge.Modules.Billing.Endpoints;

/// <summary>
/// HTTP surface of the Billing module: all of billing.ts, the reconciliation-incident routes of privacy.ts, the cash desk
/// and sales of backoffice.ts and the overdue reminders of renewals.ts.
/// </summary>
internal static class BillingEndpoints
{
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/invoices", async (HttpRequest request, Invoices invoices, CancellationToken ct) =>
                TypedResults.Ok(await invoices.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListInvoices", "Invoices, newest issue date first, with status, member, text and date filters.", ForgeAccess.Desk);

        api.MapGet("/invoices/{id}", async (string id, HttpResponse response, Invoices invoices, CancellationToken ct) =>
            {
                var invoice = await invoices.GetAsync(id, ct).ConfigureAwait(false);
                response.SetVersion(invoice.Version);
                return TypedResults.Ok(invoice);
            })
            .Describe("GetInvoice", "An invoice with its lines. Members see only their own; trainers none.", ForgeAccess.Session);

        api.MapPost("/invoices/{id}/void", async (string id, HttpRequest request, Invoices invoices, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false);
                var (voided, waiting) = await invoices.VoidAsync(id, request.IfMatch(), input, ct).ConfigureAwait(false);
                return waiting is null
                    ? Results.Json(voided)
                    : Results.Json(new ApprovalRequested(waiting), statusCode: StatusCodes.Status202Accepted);
            })
            .Produces<InvoiceVoided>()
            .Produces<ApprovalRequested>(StatusCodes.Status202Accepted)
            .Describe("VoidInvoice", "Void an invoice that has no net allocations.", ForgeAccess.Management);

        api.MapGet("/payments", async (HttpRequest request, Payments payments, CancellationToken ct) =>
                TypedResults.Ok(await payments.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListPayments", "Manually recorded payments, newest first.", ForgeAccess.Desk);

        api.MapPost("/payments", async (HttpContext http, Payments payments, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                return Respond(http, await payments.RecordAsync(input, IdempotencyKey(http.Request), http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false));
            })
            .Produces<PaymentRecorded>(StatusCodes.Status201Created)
            .Describe("RecordPayment", "Record a payment and allocate it (Idempotency-Key required).", ForgeAccess.Desk);

        api.MapGet("/payments/{id}", async (string id, Payments payments, CancellationToken ct) =>
                TypedResults.Ok(await payments.GetAsync(id, ct).ConfigureAwait(false)))
            .Describe("GetPayment", "A payment with its allocations and refunds.", ForgeAccess.Desk);

        api.MapPost("/payments/{id}/refunds", async (string id, HttpContext http, Payments payments, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                return Respond(
                    http, await payments.RefundAsync(id, input, IdempotencyKey(http.Request), http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false));
            })
            .Produces<PaymentRefunded>(StatusCodes.Status201Created)
            .Produces<PaymentRefundRequestItem>(StatusCodes.Status202Accepted)
            .Describe("CreateRefund", "Refund part of a payment, deallocating invoices as needed (Idempotency-Key required).", ForgeAccess.Owners);

        api.MapPost("/refund-requests/{id}/decision", async (string id, HttpContext http, RefundDecisions decisions, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                return TypedResults.Ok(await decisions.DecideAsync(id, input, IdempotencyKey(http.Request), http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false));
            })
            .Describe("DecideRefund", "Approve or decline a refund that waits for a second person (Idempotency-Key required).", ForgeAccess.Owners);

        api.MapGet("/admin/reconciliation-incidents", async (HttpRequest request, ReconciliationIncidents useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ListAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("ListReconciliationIncidents", "Ledger reconciliation incidents, newest first.", ForgeAccess.Owners);

        api.MapPost("/admin/reconciliation-incidents/run", async (ReconciliationIncidents useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.RunAsync(ct).ConfigureAwait(false)))
            .Describe("RunReconciliationCheck", "Reconcile the branch ledgers now.", ForgeAccess.Owners);

        api.MapPost("/admin/reconciliation-incidents/{id}/resolve", async (string id, HttpRequest request, ReconciliationIncidents useCase, CancellationToken ct) =>
                TypedResults.Ok(await useCase.ResolveAsync(id, await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("ResolveReconciliationIncident", "Resolve a reconciliation incident with a note.", ForgeAccess.Owners);

        MapFrontDesk(api);
    }

    private static void MapFrontDesk(RouteGroupBuilder api)
    {
        api.MapGet("/cash-desk", async (HttpRequest request, CashDesks cashDesks, CancellationToken ct) =>
                TypedResults.Ok(await cashDesks.GetAsync(request.QueryValues(), ct).ConfigureAwait(false)))
            .Describe("GetCashDesk", "The open cash session with live totals, and recent closed ones.", ForgeAccess.Desk);

        api.MapPut("/cash-desk", async (HttpRequest request, CashDesks cashDesks, CancellationToken ct) =>
                TypedResults.Ok(await cashDesks.SetAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("SetCashDesk", "Open the cash desk with a float, or close it with the counted cash.", ForgeAccess.Desk);

        api.MapPost("/sales", async (HttpContext http, CounterSales sales, CancellationToken ct) =>
            {
                var input = await JsonBody.ReadAsync(http.Request, cancellationToken: ct).ConfigureAwait(false);
                return Respond(http, await sales.CreateAsync(input, IdempotencyKey(http.Request), http.Request.Path.Value ?? string.Empty, ct).ConfigureAwait(false));
            })
            .Produces<SaleCreated>(StatusCodes.Status201Created)
            .Describe("CreateSale", "Sell stock items to a member: invoice and stock movement in one step (Idempotency-Key required).", ForgeAccess.Desk);

        api.MapPost("/billing/overdue-reminders", async (HttpRequest request, OverdueReminders reminders, CancellationToken ct) =>
                TypedResults.Ok(await reminders.RunAsync(await JsonBody.ReadAsync(request, cancellationToken: ct).ConfigureAwait(false), ct).ConfigureAwait(false)))
            .Describe("QueueOverdueReminders", "Queue a reminder for every overdue invoice whose member opted in.", ForgeAccess.Management);
    }

    private static string? IdempotencyKey(HttpRequest request) =>
        request.Headers.TryGetValue("Idempotency-Key", out var value) ? value.ToString() : null;

    /// <summary>Replays carry no Location, like the BFF.</summary>
    private static IResult Respond(HttpContext http, IdempotentResponse response)
    {
        if (response.Location is { } location)
        {
            http.Response.Headers.Location = $"{ApiPaths.Prefix}{location}";
        }

        return Results.Json(response.Body, statusCode: response.Status);
    }

    private static RouteHandlerBuilder Describe(this RouteHandlerBuilder builder, string operationId, string summary, ForgeAccess access) =>
        builder.WithForgeAccess(access).WithName(operationId).WithTags("Billing").WithSummary(summary);
}
