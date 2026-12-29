using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Biometrics.Domain;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Biometrics.Application;

/// <summary>Punch review list, ingest from the gateway (A22 classification) and manual resolution (biometrics.ts).</summary>
public sealed class BiometricPunches(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IMemberRecords members,
    IMemberLifecycle lifecycle,
    IMemberAccessStatusReader accessStatuses,
    BiometricPunchFetcher fetcher,
    IKeysetCursorCodec cursors,
    IBiometricStore store,
    BiometricSupport support,
    IMemberBiometricSync biometricSync)
{
    private static readonly string[] Actions = ["assign_and_admit", "admit_override", "dismiss"];

    public async Task<BiometricPunchList> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("status", "serial", "cursor", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var status = BiometricSupport.OptionalQuery(query.Get("status"), "status", 32);
        var serial = BiometricSupport.OptionalQuery(query.Get("serial"), "serial", 128);
        var pageSize = Input.Limit(query.Get("limit"), 100, 100);
        var filterKey = cursors.FilterKey("biometric-punches", status, serial);
        var after = cursors.Decode<BiometricPunchCursor>(query.Get("cursor"), filterKey);
        var rows = await store.PunchesAsync(branch.Id, status, serial, after, pageSize + 1, cancellationToken).ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new BiometricPunchCursor(row.PunchAt, row.CreatedAt, row.Id));
        return new BiometricPunchList(page.Items, page.NextCursor);
    }

    public async Task<BiometricIngestSummary> IngestAsync(Func<CancellationToken, Task<JsonElement>> readBody, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(readBody);
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        await throttle.HitAsync("bio-punches-ingest", branch.Id, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var input = await BiometricSupport.TolerantBodyAsync(readBody, cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.GymDay(branch.TimeZone, support.Clock.GetCurrentInstant());
        var fromDate = Input.IsTruthy(Input.Get(input, "fromDate")) ? Input.Day(Input.Get(input, "fromDate"), "fromDate") : today;
        var toDate = Input.IsTruthy(Input.Get(input, "toDate")) ? Input.Day(Input.Get(input, "toDate"), "toDate") : today;
        if (string.CompareOrdinal(toDate, fromDate) < 0)
        {
            throw Problem.Invalid("toDate cannot precede fromDate.");
        }

        var serial = Input.Optional(Input.Get(input, "serial"), "serial", 128);
        var externalUserId = Input.Optional(Input.Get(input, "externalUserId"), "externalUserId", 64);
        var rawSkew = Input.Get(input, "maxSkewMinutes");
        var maxSkewMinutes = Input.IsNullish(rawSkew) ? 5 : (int)Input.WholeNumber(rawSkew, "maxSkewMinutes", 1, 1440);

        if (serial is not null)
        {
            await support.VerifyDeviceAsync(branch.Id, serial, cancellationToken).ConfigureAwait(false);
        }

        return await fetcher.FetchAsync(
            branch,
            new PunchWindow(fromDate, toDate, serial, externalUserId, maxSkewMinutes),
            new PunchRecorder(actor.UserId, Actor: null, AuditEmpty: true),
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Returns <see cref="BiometricPunchDismissed"/> or <see cref="BiometricPunchResolved"/>.</summary>
    public async Task<object> ResolveAsync(string idParam, JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var punchId = Input.RequiredString(BiometricSupport.Element(idParam), "id", 64);
        var action = Input.Choice(Input.Get(input, "action"), "action", Actions);
        if (action != "dismiss" && actor.BranchClosed)
        {
            throw Problem.BranchClosed();
        }

        var overrideReason = Input.Optional(Input.Get(input, "reason"), "reason", 300);
        var targetMemberId = Input.Optional(Input.Get(input, "memberId"), "memberId", 64);

        var result = await unitOfWork.InTransactionAsync<object>(
            async ct =>
            {
                var punch = await store.PunchForUpdateAsync(branch.Id, punchId, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Biometric punch event not found.");
                if (punch.IngestStatus is "admitted" or "resolved" or "dismissed" || punch.AttendanceId is not null)
                {
                    throw Problem.Conflict($"Punch event has already been handled ({punch.IngestStatus}).");
                }

                if (action == "dismiss")
                {
                    await store.DismissPunchAsync(punch.Id, actor.UserId, ct).ConfigureAwait(false);
                    await audit.WriteAsync(
                        "biometric.punch_resolved", "biometric_punch_event", punch.Id, new Dictionary<string, object?> { ["action"] = "dismiss" },
                        cancellationToken: ct).ConfigureAwait(false);
                    return new BiometricPunchDismissed(punch.Id, "dismissed", null);
                }

                var resolvedMemberId = targetMemberId ?? punch.MemberId ?? throw Problem.Invalid("Select a Forge member to admit this punch.");
                var member = await members.FindAsync(resolvedMemberId, forUpdate: true, active: false, ct).ConfigureAwait(false);
                if (member.Status == "anonymized")
                {
                    throw Problem.Conflict("Anonymized members cannot check in.");
                }

                if ((await store.SuspendedMembersAsync(branch.Id, [member.Id], ct).ConfigureAwait(false)).Count > 0)
                {
                    throw new ForgeProblemException(403, "member-suspended", "Member is suspended.");
                }

                var day = GymCalendar.GymDay(branch.TimeZone, punch.PunchAt);
                var localDay = GymCalendar.ParseDate(day);
                await lifecycle.ReconcileAsync(branch.Id, member.Id, localDay, branch.TimeZone, ct).ConfigureAwait(false);
                var access = await accessStatuses.GetAsync(branch.Id, [member.Id], localDay, ct).ConfigureAwait(false);
                var active = access.GetValueOrDefault(member.Id) == "active";

                if (action == "assign_and_admit" && !active)
                {
                    throw Problem.Conflict("Member has no active membership covering this punch date. Use Management Override with a reason.");
                }

                if (action == "admit_override")
                {
                    if (overrideReason is null || overrideReason.Length < 3)
                    {
                        throw Problem.Invalid("A documented reason is required for override admission.");
                    }

                    if (!active && !actor.Can(Permissions.AttendanceOverride))
                    {
                        throw Problem.Forbidden("Only Owners or Managers may admit inactive/frozen biometric punches via override.");
                    }
                }

                if (targetMemberId is not null)
                {
                    if (!actor.Can(Permissions.DevicesManage))
                    {
                        throw Problem.Forbidden("Only Owners or Managers may create or overwrite biometric member mappings.");
                    }

                    await store.UpsertMappingByDeviceUserAsync(ForgeId.New("bm"), branch.Id, member.Id, punch.DeviceSerial, punch.ExternalUserId, ct)
                        .ConfigureAwait(false);
                }

                var attendanceId = ForgeId.New("att");
                await store.InsertAttendanceAsync(
                    new AttendanceWrite(
                        attendanceId,
                        branch.Id,
                        member.Id,
                        day,
                        punch.PunchAt,
                        action == "admit_override" ? overrideReason : "Manual biometric punch review",
                        actor.UserId,
                        support.Clock.GetCurrentInstant()),
                    ct).ConfigureAwait(false);
                await store.ResolvePunchAsync(punch.Id, member.Id, attendanceId, actor.UserId, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "biometric.punch_resolved",
                    "biometric_punch_event",
                    punch.Id,
                    new Dictionary<string, object?> { ["action"] = action, ["memberId"] = member.Id, ["attendanceId"] = attendanceId },
                    cancellationToken: ct).ConfigureAwait(false);
                return new BiometricPunchResolved(punch.Id, "resolved", member.Id, attendanceId);
            },
            cancellationToken).ConfigureAwait(false);
        if (targetMemberId is not null && result is BiometricPunchResolved resolved)
        {
            await biometricSync.SyncBestEffortAsync(resolved.MemberId, cancellationToken).ConfigureAwait(false);
        }

        return result;
    }
}
