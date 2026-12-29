using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Portal.Application;

/// <summary>Health consent (member-granted) and body assessments (trainer-recorded, <c>frg_hd1</c>-encrypted).</summary>
public sealed class HealthRecords(
    ICurrentSession currentSession,
    HealthMembers healthMembers,
    IBranchDirectory branches,
    IPortalStore store,
    IHealthData healthData,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    public async Task<ConsentGranted> GrantConsentAsync(string memberId, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        if (session.Can(Permissions.HealthRecord))
        {
            throw Problem.Forbidden("Only the member may grant health consent.");
        }

        Input.RequireObject(input);
        var purpose = Input.Optional(Input.Get(input, "purpose"), "purpose", 64) ?? "assessments";
        var evidenceNote = Input.RequiredString(Input.Get(input, "evidenceNote"), "evidenceNote", 500);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var member = await healthMembers.FindAsync(memberId, trainerOnly: false, lockRow: true, ct).ConfigureAwait(false);
                    var id = ForgeId.New("cns");
                    var grantedAt = clock.GetCurrentInstant();
                    await store.InsertConsentAsync(id, session.BranchId, member.Id, purpose, grantedAt, evidenceNote, session.UserId, ct).ConfigureAwait(false);
                    await audit.WriteAsync("consent.granted", "consent", id, new Dictionary<string, object?> { ["purpose"] = purpose }, cancellationToken: ct)
                        .ConfigureAwait(false);
                    return new ConsentGranted(id, member.Id, purpose, JsTimestamp.Format(grantedAt));
                },
                cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task<ConsentWithdrawn> WithdrawConsentAsync(string consentId, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        if (session.Can(Permissions.HealthRecord))
        {
            throw Problem.Forbidden("Only the member may withdraw health consent.");
        }

        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var item = await store.ConsentAsync(consentId, session.BranchId, ct).ConfigureAwait(false)
                        ?? throw Problem.Missing("Consent not found.");
                    await healthMembers.FindAsync(item.MemberId, trainerOnly: false, lockRow: true, ct).ConfigureAwait(false);
                    var withdrawnAt = await store.WithdrawConsentAsync(item.Id, session.BranchId, ct).ConfigureAwait(false);
                    await audit.WriteAsync("consent.withdrawn", "consent", item.Id, cancellationToken: ct).ConfigureAwait(false);
                    return new ConsentWithdrawn(item.Id, JsTimestamp.Format(withdrawnAt));
                },
                cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task<Assessments> ListAssessmentsAsync(string memberId, CancellationToken cancellationToken)
    {
        var member = await healthMembers.FindAsync(memberId, trainerOnly: false, lockRow: false, cancellationToken).ConfigureAwait(false);
        var active = await store.HasActiveAssessmentConsentAsync(member.BranchId, member.Id, cancellationToken).ConfigureAwait(false);
        var rows = await store.AssessmentsAsync(member.BranchId, member.Id, cancellationToken).ConfigureAwait(false);
        var items = rows.Select(row =>
            {
                var opened = healthData.Open(row.MeasuresJson, row.Notes, new HealthRecordKey(member.BranchId, member.Id, row.Id));
                return new AssessmentItem(row.Id, row.AssessedOn, row.AssessorUserId, opened.MeasuresJson, opened.Notes, row.ConsentId);
            })
            .ToList();
        var consents = await store.ConsentsAsync(member.BranchId, member.Id, cancellationToken).ConfigureAwait(false);
        if (items.Count > 0 && currentSession.Require().Role != Roles.Member)
        {
            // Who looked, whose and when: never what it says. Without the row, nothing is shown.
            await audit.WriteAsync("assessment.viewed", "health_record", member.Id, cancellationToken: cancellationToken).ConfigureAwait(false);
        }

        return new Assessments(
            active, HealthMembers.Disclaimer, items,
            [.. consents.Select(r => new ConsentItem(r.Id, r.Purpose, r.EvidenceNote, JsTimestamp.Format(r.GrantedAt), JsTimestamp.Format(r.WithdrawnAt)))]);
    }

    public async Task<(string MemberId, AssessmentCreated Body)> CreateAssessmentAsync(string memberId, JsonElement input, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        Input.RequireObject(input);
        var rawMeasures = Input.Get(input, "measuresJson");
        var measures = Input.IsTruthy(rawMeasures) ? Input.JsonObjectString(rawMeasures, "measuresJson") : "{}";
        var rawDay = Input.Get(input, "assessedOn");
        var assessedOn = Input.IsTruthy(rawDay)
            ? Input.Day(rawDay, "assessedOn")
            : GymCalendar.GymDay((await branches.CurrentAsync(cancellationToken).ConfigureAwait(false)).TimeZone, clock.GetCurrentInstant());
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var member = await healthMembers.FindAsync(memberId, trainerOnly: true, lockRow: true, ct).ConfigureAwait(false);
                    var consentId = await store.LockActiveAssessmentConsentAsync(session.BranchId, member.Id, ct).ConfigureAwait(false)
                        ?? throw Problem.Conflict("Active assessment consent is required.", "consent-required");
                    var assessmentId = ForgeId.New("asm");
                    // Normalize through jsonb first so reads return exactly the text PostgreSQL used to return, then encrypt.
                    var normalized = await store.NormalizeJsonAsync(measures, ct).ConfigureAwait(false);
                    var sealedMeasures = healthData.Seal(
                        new HealthPayload(normalized, Input.Optional(Input.Get(input, "notes"), "notes", 2000)),
                        new HealthRecordKey(member.BranchId, member.Id, assessmentId));
                    await store.InsertAssessmentAsync(
                            assessmentId, session.BranchId, member.Id, assessedOn, session.UserId, sealedMeasures, consentId, clock.GetCurrentInstant(), ct)
                        .ConfigureAwait(false);
                    await audit.WriteAsync(
                            "assessment.created", "assessment", assessmentId, new Dictionary<string, object?> { ["memberId"] = member.Id },
                            cancellationToken: ct)
                        .ConfigureAwait(false);
                    return (member.Id, new AssessmentCreated(assessmentId, assessedOn, HealthMembers.Disclaimer));
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}
