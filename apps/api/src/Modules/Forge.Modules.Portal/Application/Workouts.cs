using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Portal.Application;

/// <summary><c>GET /members/{id}/workout-plans</c>: the member sees published versions only.</summary>
public sealed class ListWorkoutPlans(ICurrentSession currentSession, HealthMembers healthMembers, IPortalStore store)
{
    public async Task<WorkoutPlans> ExecuteAsync(string memberId, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var member = await healthMembers.FindAsync(memberId, trainerOnly: false, lockRow: false, cancellationToken).ConfigureAwait(false);
        var plans = await store.PlansAsync(member.BranchId, member.Id, cancellationToken).ConfigureAwait(false);
        var versions = plans.Count == 0
            ? []
            : await store.VersionsAsync([.. plans.Select(p => p.Id)], session.Role == Roles.Member, cancellationToken).ConfigureAwait(false);
        var byPlan = versions.ToLookup(v => v.PlanId);
        var items = plans.Select(p => new WorkoutPlanItem(
                p.Id, p.Title, p.TrainerId,
                [.. byPlan[p.Id].Select(v => new WorkoutVersionItem(
                    v.Id, v.VersionNo, v.ContentJson, v.PublishedAt is not null, PgJsonTimestamp.Format(v.PublishedAt), PgJsonTimestamp.Format(v.CreatedAt)))]))
            .ToList();
        return new WorkoutPlans(items, HealthMembers.Disclaimer);
    }
}

/// <summary>
/// <c>POST /members/{id}/workout-plans</c> (new plan + draft version 1) and <c>POST /workout-plans/{id}/versions</c>
/// (next draft version); the assigned trainer only.
/// </summary>
public sealed class WriteWorkoutPlan(
    ICurrentSession currentSession, HealthMembers healthMembers, IPortalStore store, IUnitOfWork unitOfWork, IAuditWriter audit, IClock clock)
{
    public sealed record Written(string MemberId, string PlanId, string Title, string VersionId, int VersionNo);

    public async Task<(string MemberId, WorkoutPlanCreated Body)> CreatePlanAsync(string memberId, JsonElement input, CancellationToken cancellationToken)
    {
        var w = await ExecuteAsync(memberId, input, newPlan: true, cancellationToken).ConfigureAwait(false);
        return (w.MemberId, new WorkoutPlanCreated(w.PlanId, w.Title, w.VersionId, w.VersionNo));
    }

    public async Task<(string MemberId, WorkoutVersionCreated Body)> AddVersionAsync(string planId, JsonElement input, CancellationToken cancellationToken)
    {
        var w = await ExecuteAsync(planId, input, newPlan: false, cancellationToken).ConfigureAwait(false);
        return (w.MemberId, new WorkoutVersionCreated(w.VersionId, w.VersionNo, false));
    }

    private async Task<Written> ExecuteAsync(string id, JsonElement input, bool newPlan, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        Input.RequireObject(input);
        var rawContent = Input.Get(input, "contentJson");
        var content = Input.IsTruthy(rawContent) ? Input.JsonObjectString(rawContent, "contentJson") : "{}";
        if (!session.Can(Permissions.HealthRecord) || string.IsNullOrEmpty(session.TrainerId))
        {
            throw Problem.Missing("Workout plan not found.");
        }

        var trainerId = session.TrainerId;
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var existing = newPlan ? null : await store.LockPlanAsync(id, session.BranchId, ct).ConfigureAwait(false);
                    if (!newPlan && existing is null)
                    {
                        throw Problem.Missing("Workout plan not found.");
                    }

                    var member = await healthMembers.FindAsync(existing?.MemberId ?? id, trainerOnly: true, lockRow: true, ct).ConfigureAwait(false);
                    var planId = existing?.Id ?? ForgeId.New("wp");
                    var title = existing?.Title ?? Input.RequiredString(Input.Get(input, "title"), "title");
                    var versionNo = 1;
                    if (existing is null)
                    {
                        await store.InsertPlanAsync(planId, session.BranchId, member.Id, trainerId, title, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                    }
                    else
                    {
                        versionNo = await store.LastVersionAsync(planId, ct).ConfigureAwait(false) + 1;
                    }

                    var versionId = ForgeId.New("wpv");
                    await store.InsertVersionAsync(versionId, planId, versionNo, content, session.UserId, clock.GetCurrentInstant(), ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                            newPlan ? "workout_plan.created" : "workout_plan.version_created", "workout_plan", planId,
                            new Dictionary<string, object?> { ["versionNo"] = versionNo }, cancellationToken: ct)
                        .ConfigureAwait(false);
                    return new Written(member.Id, planId, title, versionId, versionNo);
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}

/// <summary><c>POST /workout-plans/{id}/versions/{versionId}/publish</c>: published versions are immutable.</summary>
public sealed class PublishWorkoutVersion(
    ICurrentSession currentSession, HealthMembers healthMembers, IPortalStore store, IUnitOfWork unitOfWork, IAuditWriter audit, IClock clock)
{
    public async Task<WorkoutVersionPublished> ExecuteAsync(string planId, string versionId, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        if (!session.Can(Permissions.HealthRecord) || string.IsNullOrEmpty(session.TrainerId))
        {
            throw Problem.Missing("Workout plan not found.");
        }

        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var plan = await store.LockPlanAsync(planId, session.BranchId, ct).ConfigureAwait(false)
                        ?? throw Problem.Missing("Workout plan not found.");
                    await healthMembers.FindAsync(plan.MemberId, trainerOnly: true, lockRow: true, ct).ConfigureAwait(false);
                    var version = await store.LockVersionAsync(versionId, plan.Id, ct).ConfigureAwait(false)
                        ?? throw Problem.Missing("Workout version not found.");
                    if (version.PublishedAt is not null)
                    {
                        throw Problem.Conflict("Published workout plan versions are immutable.");
                    }

                    var publishedAt = clock.GetCurrentInstant();
                    await store.PublishAsync(version.Id, publishedAt, ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "workout_plan.published", "workout_plan", plan.Id, new Dictionary<string, object?> { ["versionNo"] = version.VersionNo },
                            cancellationToken: ct)
                        .ConfigureAwait(false);
                    return new WorkoutVersionPublished(version.Id, version.VersionNo, true, JsTimestamp.Format(publishedAt));
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
