using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Operations.Domain;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Operations.Application.Complaints;

/// <summary>
/// Complaint management (WF-48, complaints.ts). Desk staff log and work complaints; only management closes them.
/// Updates need <c>If-Match</c>, and every change is audited.
/// </summary>
public sealed class ComplaintDesk(
    ICurrentSession currentSession,
    IMemberRecords members,
    IKeysetCursorCodec cursors,
    IComplaintStore store,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    public async Task<ComplaintPage> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("status", "cursor", "limit");
        var actor = currentSession.Require();
        var status = query.Get("status") is { Length: > 0 } raw
            ? Input.Choice(JsonSerializer.SerializeToElement(raw), "status", ComplaintRules.Statuses)
            : null;
        var pageSize = Input.Limit(query.Get("limit"), 50, 200);
        var filterKey = cursors.FilterKey("complaints", status);
        var after = cursors.Decode<ComplaintCursor>(query.Get("cursor"), filterKey);
        var rows = await store.ListAsync(actor.BranchId, status, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new ComplaintCursor(ComplaintRules.ListRank(row.Status), row.CreatedAt, row.Id));
        return new ComplaintPage(page.Items, page.NextCursor);
    }

    public Task<Complaint> CreateAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var memberId = Input.Optional(Input.Get(input, "memberId"), "memberId", 64);
        var category = Input.Choice(Input.Get(input, "category"), "category", ComplaintRules.Categories);
        var priority = PriorityOr(input, "normal");
        var subject = Input.RequiredString(Input.Get(input, "subject"), "subject", 200);
        var details = Input.RequiredString(Input.Get(input, "details"), "details", 2000);
        var assigneeUserId = Input.Optional(Input.Get(input, "assigneeUserId"), "assigneeUserId", 64);
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                if (memberId is not null)
                {
                    await members.FindAsync(memberId, forUpdate: false, active: true, ct).ConfigureAwait(false);
                }

                await RequireStaffAsync(actor.BranchId, assigneeUserId, ct).ConfigureAwait(false);
                var id = ForgeId.New("cmp");
                await store.InsertAsync(
                    new NewComplaint(id, actor.BranchId, memberId, category, priority, subject, details, assigneeUserId, actor.UserId, clock.GetCurrentInstant()), ct)
                    .ConfigureAwait(false);
                await audit.WriteAsync(
                    "complaint.created",
                    "complaint",
                    id,
                    new Dictionary<string, object?> { ["category"] = category, ["priority"] = priority, ["memberId"] = memberId },
                    cancellationToken: ct).ConfigureAwait(false);
                return await store.GetAsync(id, ct).ConfigureAwait(false);
            },
            cancellationToken);
    }

    public Task<Complaint> UpdateAsync(string complaintId, string? ifMatch, JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        return unitOfWork.InTransactionAsync(
            async ct =>
            {
                var current = await store.LockAsync(actor.BranchId, complaintId, ct).ConfigureAwait(false) ?? throw Problem.Missing("Complaint not found.");
                EntityVersion.Match(ifMatch, current.Version);
                var status = Input.IsNullish(Input.Get(input, "status"))
                    ? current.Status
                    : Input.Choice(Input.Get(input, "status"), "status", ComplaintRules.Statuses);
                if (!ComplaintRules.CanMove(current.Status, status))
                {
                    throw Problem.Conflict($"A {ComplaintRules.Label(current.Status)} complaint cannot move to {ComplaintRules.Label(status)}.");
                }

                if (status == "closed" && status != current.Status && !actor.Can(Permissions.ComplaintsClose))
                {
                    throw Problem.Forbidden("Only management can close complaints.");
                }

                var priority = PriorityOr(input, current.Priority);
                var assignee = current.AssigneeUserId;
                if (Input.Get(input, "assigneeUserId") is { } newAssignee)
                {
                    assignee = Input.Optional(newAssignee, "assigneeUserId", 64);
                    await RequireStaffAsync(actor.BranchId, assignee, ct).ConfigureAwait(false);
                }

                var resolution = Input.Get(input, "resolution") is { } newResolution
                    ? Input.Optional(newResolution, "resolution", 1000)
                    : current.Resolution;
                if (ComplaintRules.IsSettled(status) && resolution is null)
                {
                    throw Problem.Invalid("resolution is required to resolve or close a complaint.");
                }

                var resolvedAt = ComplaintRules.IsSettled(status) ? current.ResolvedAt ?? clock.GetCurrentInstant() : (Instant?)null;
                await store.UpdateAsync(new ComplaintState(current.Id, status, priority, assignee, resolution, resolvedAt, current.Version), ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "complaint.updated",
                    "complaint",
                    current.Id,
                    new Dictionary<string, object?> { ["from"] = current.Status, ["to"] = status, ["assigneeUserId"] = assignee },
                    cancellationToken: ct).ConfigureAwait(false);
                return await store.GetAsync(current.Id, ct).ConfigureAwait(false);
            },
            cancellationToken);
    }

    private static string PriorityOr(JsonElement input, string fallback) =>
        Input.IsNullish(Input.Get(input, "priority")) ? fallback : Input.Choice(Input.Get(input, "priority"), "priority", ComplaintRules.Priorities);

    private async Task RequireStaffAsync(string branchId, string? userId, CancellationToken cancellationToken)
    {
        if (userId is not null && !await store.IsActiveStaffAsync(branchId, userId, cancellationToken).ConfigureAwait(false))
        {
            throw Problem.Invalid("assigneeUserId must be an active staff member of this branch.");
        }
    }
}
