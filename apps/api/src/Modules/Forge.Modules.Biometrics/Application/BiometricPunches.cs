using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Biometrics.Domain;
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
    IBiometricGateway gateway,
    IBiometricStore store,
    BiometricSupport support,
    IMemberBiometricSync biometricSync)
{
    private static readonly string[] Actions = ["assign_and_admit", "admit_override", "dismiss"];

    public async Task<BiometricPunchList> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("status", "serial", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var status = BiometricSupport.OptionalQuery(query.Get("status"), "status", 32);
        var serial = BiometricSupport.OptionalQuery(query.Get("serial"), "serial", 128);
        var limit = Input.Limit(query.Get("limit"), 100, 100);
        return new BiometricPunchList(await store.PunchesAsync(branch.Id, status, serial, limit, cancellationToken).ConfigureAwait(false));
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

        var connection = await support.ActiveConnectionAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        var reply = await gateway.GetPunchDataAsync(connection, fromDate, toDate, serial, externalUserId, cancellationToken).ConfigureAwait(false);
        var serverNow = support.Clock.GetCurrentInstant();
        var sorted = reply.Items
            .Select(raw => (Raw: raw, Time: BiometricSupport.JsText(raw, "PunchTime")))
            .OrderBy(p => p.Time, StringComparer.Ordinal)
            .ToList();

        var counts = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                // One ingest per branch at a time, so two runs cannot both admit a member inside the duplicate window.
                await store.LockIngestAsync(branch.Id, ct).ConfigureAwait(false);
                return await IngestSortedAsync(actor.UserId, branch, sorted.ConvertAll(p => p.Raw), serverNow, maxSkewMinutes, ct).ConfigureAwait(false);
            },
            cancellationToken).ConfigureAwait(false);
        return new BiometricIngestSummary(
            reply.Message, fromDate, toDate, counts.Fetched, counts.Inserted, counts.ReplayedSkipped, counts.Admitted, counts.NeedsReview,
            counts.CooldownDuplicates);
    }

    /// <summary>Returns <see cref="BiometricPunchDismissed"/> or <see cref="BiometricPunchResolved"/>.</summary>
    public async Task<object> ResolveAsync(string idParam, JsonElement input, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var punchId = Input.RequiredString(BiometricSupport.Element(idParam), "id", 64);
        var action = Input.Choice(Input.Get(input, "action"), "action", Actions);
        var overrideReason = Input.Optional(Input.Get(input, "reason"), "reason", 300);
        var targetMemberId = Input.Optional(Input.Get(input, "memberId"), "memberId", 64);
        var privileged = actor.Role is "owner" or "manager";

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

                    if (!active && !privileged)
                    {
                        throw Problem.Forbidden("Only Owners or Managers may admit inactive/frozen biometric punches via override.");
                    }
                }

                if (targetMemberId is not null)
                {
                    if (!privileged)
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

    private async Task<IngestCounts> IngestSortedAsync(
        string userId, BranchInfo branch, List<JsonElement> sorted, Instant serverNow, int maxSkewMinutes, CancellationToken ct)
    {
        var cooldownMinutes = Math.Max(0, await store.CooldownMinutesAsync(branch.Id, ct).ConfigureAwait(false) ?? 60);
        var revoked = await store.RevokedSerialsAsync(branch.Id, ct).ConfigureAwait(false);
        var counts = new IngestCounts { Fetched = sorted.Count };

        var punches = sorted
            .Select(raw => (
                Raw: raw,
                Serial: BiometricSupport.Cut(Input.JsTrim(BiometricSupport.JsText(raw, "DeviceID")), 128),
                User: BiometricSupport.Cut(Input.JsTrim(BiometricSupport.JsText(raw, "UserID")), 128),
                Time: BiometricSupport.Cut(Input.JsTrim(BiometricSupport.JsText(raw, "PunchTime")), 64)))
            .Where(p => p.Serial.Length > 0 && p.User.Length > 0 && p.Time.Length > 0)
            .ToList();

        // One query for every (device, user) pair in the batch instead of one per punch.
        var pairs = punches.Select(p => (p.Serial, p.User)).Distinct().ToList();
        var mappings = pairs.Count == 0
            ? new Dictionary<(string, string), MappedMember>()
            : (await store.MappedMembersAsync(branch.Id, pairs.ConvertAll(p => p.Serial), pairs.ConvertAll(p => p.User), ct).ConfigureAwait(false))
                .ToDictionary(m => (m.DeviceSerial, m.ExternalUserId));

        // reconcile_member is idempotent for a fixed day and neither it nor the access status reads attendance or punch
        // rows, so one reconcile per member and one access lookup per (member, day) give the same answers as doing both
        // for every punch. Sorted ids keep the row-lock order stable.
        var currentDay = GymCalendar.GymDay(branch.TimeZone, serverNow);
        var mappedMemberIds = mappings.Values.Select(m => m.MemberId).Distinct().Order(StringComparer.Ordinal).ToList();
        // Desk check-in locks the member row; taking the same locks here keeps a desk check-in and an ingest from both
        // admitting one member inside the duplicate window.
        if (mappedMemberIds.Count > 0)
        {
            await store.LockMembersAsync(branch.Id, mappedMemberIds, ct).ConfigureAwait(false);
        }

        foreach (var memberId in mappedMemberIds)
        {
            await lifecycle.ReconcileAsync(branch.Id, memberId, GymCalendar.ParseDate(currentDay), branch.TimeZone, ct).ConfigureAwait(false);
        }

        var parsed = punches.ConvertAll(p => GymCalendar.ParseDeviceLocalPunchAt(branch.TimeZone, p.Time));
        var accessByMemberDay = new Dictionary<(string MemberId, string Day), string>();
        var suspended = mappedMemberIds.Count == 0
            ? new HashSet<string>(StringComparer.Ordinal)
            : (await store.SuspendedMembersAsync(branch.Id, mappedMemberIds, ct).ConfigureAwait(false)).ToHashSet(StringComparer.Ordinal);
        var membersByDay = punches
            .Select((p, i) => (Mapped: mappings.GetValueOrDefault((p.Serial, p.User)), Day: parsed[i] is { } at ? GymCalendar.GymDay(branch.TimeZone, at) : currentDay))
            .Where(x => x.Mapped is not null)
            .GroupBy(x => x.Day, x => x.Mapped!.MemberId, StringComparer.Ordinal);
        foreach (var group in membersByDay)
        {
            var statuses = await accessStatuses.GetAsync(
                branch.Id, group.Distinct(StringComparer.Ordinal).ToList(), GymCalendar.ParseDate(group.Key), ct).ConfigureAwait(false);
            foreach (var memberId in group)
            {
                accessByMemberDay[(memberId, group.Key)] = statuses.GetValueOrDefault(memberId, "inactive");
            }
        }

        for (var i = 0; i < punches.Count; i++)
        {
            var (raw, serial, user, time) = punches[i];
            var punchAt = parsed[i];
            var mapped = mappings.GetValueOrDefault((serial, user));
            var accessStatus = "inactive";
            Instant? lastCheckInAt = null;
            if (mapped is not null)
            {
                var punchDay = punchAt is { } at ? GymCalendar.GymDay(branch.TimeZone, at) : currentDay;
                accessStatus = suspended.Contains(mapped.MemberId) ? "suspended" : accessByMemberDay[(mapped.MemberId, punchDay)];

                // Stays per punch: an admitted punch earlier in this batch is a prior check-in for the next one.
                lastCheckInAt = await store.LastCheckInAsync(branch.Id, mapped.MemberId, punchAt ?? serverNow, ct).ConfigureAwait(false);
            }

            var decision = PunchClassifier.Classify(new PunchClassificationInput(
                branch.TimeZone,
                time,
                serverNow,
                maxSkewMinutes,
                revoked.Contains(serial),
                mapped is null ? null : new PunchMapping(mapped.MemberId, mapped.MemberStatus, accessStatus),
                lastCheckInAt,
                cooldownMinutes));

            var punchId = ForgeId.New("bp");
            var inserted = await store.InsertPunchAsync(
                new PunchWrite(
                    punchId,
                    branch.Id,
                    serial,
                    BiometricSupport.Truthy(raw, "DeviceName") ? BiometricSupport.Cut(BiometricSupport.JsText(raw, "DeviceName"), 200) : null,
                    user,
                    time,
                    decision.PunchAt,
                    BiometricSupport.Truthy(raw, "InsertedOn") ? BiometricSupport.Cut(BiometricSupport.JsText(raw, "InsertedOn"), 64) : null,
                    BiometricSupport.Truthy(raw, "InOutMode") ? BiometricSupport.Cut(BiometricSupport.JsText(raw, "InOutMode"), 32) : null,
                    BiometricSupport.Truthy(raw, "VerifyMode") ? BiometricSupport.Cut(BiometricSupport.JsText(raw, "VerifyMode"), 64) : null,
                    mapped?.MemberId,
                    decision.IngestStatus),
                ct).ConfigureAwait(false);
            if (!inserted)
            {
                counts.ReplayedSkipped += 1;
                continue;
            }

            counts.Inserted += 1;
            if (decision.IngestStatus == "admitted" && mapped is not null)
            {
                var attendanceId = ForgeId.New("att");
                await store.InsertAttendanceAsync(
                    new AttendanceWrite(
                        attendanceId, branch.Id, mapped.MemberId, decision.PunchGymDay, decision.PunchAt, null, userId, support.Clock.GetCurrentInstant()),
                    ct).ConfigureAwait(false);
                await store.LinkPunchAttendanceAsync(punchId, attendanceId, ct).ConfigureAwait(false);
                counts.Admitted += 1;
            }
            else if (decision.IngestStatus == "cooldown_duplicate")
            {
                counts.CooldownDuplicates += 1;
            }
            else
            {
                counts.NeedsReview += 1;
            }
        }

        await audit.WriteAsync(
            "biometric.punches_ingested",
            "branch",
            branch.Id,
            new Dictionary<string, object?>
            {
                ["fetched"] = counts.Fetched,
                ["inserted"] = counts.Inserted,
                ["replayedSkipped"] = counts.ReplayedSkipped,
                ["admitted"] = counts.Admitted,
                ["needsReview"] = counts.NeedsReview,
                ["cooldownDuplicates"] = counts.CooldownDuplicates,
            },
            cancellationToken: ct).ConfigureAwait(false);
        return counts;
    }

    private sealed class IngestCounts
    {
        public int Fetched { get; init; }

        public int Inserted { get; set; }

        public int ReplayedSkipped { get; set; }

        public int Admitted { get; set; }

        public int NeedsReview { get; set; }

        public int CooldownDuplicates { get; set; }
    }
}
