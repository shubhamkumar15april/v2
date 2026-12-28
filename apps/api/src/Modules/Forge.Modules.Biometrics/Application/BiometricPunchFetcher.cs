using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Biometrics.Domain;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Biometrics.Application;

/// <summary>The branch-local days to fetch, optionally for one device or device user.</summary>
public sealed record PunchWindow(string FromDate, string ToDate, string? Serial, string? ExternalUserId, int MaxSkewMinutes);

/// <summary>
/// Who fetches: <paramref name="RecordedBy"/> is stored on the check-ins, <paramref name="Actor"/> null audits the
/// current session. Without <paramref name="AuditEmpty"/>, a fetch that found nothing new writes no audit row.
/// </summary>
public sealed record PunchRecorder(string RecordedBy, AuditActor? Actor, bool AuditEmpty);

/// <summary>
/// Fetches and stores one branch's punches (<c>fetchPunches()</c> in biometrics.ts): the body of
/// <c>POST /integrations/biometrics/punches/ingest</c>, shared with <see cref="PunchFetchTask"/>.
/// </summary>
public sealed class BiometricPunchFetcher(
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IMemberLifecycle lifecycle,
    IMemberAccessStatusReader accessStatuses,
    IBiometricGateway gateway,
    IBiometricStore store,
    BiometricSupport support)
{
    /// <summary>
    /// Punches in one transaction. A busy gym's first fetch, or one after an outage, is thousands: saved together they could
    /// run into the statement limit and be lost each time, and would keep its members locked for the desk.
    /// </summary>
    internal const int PunchesPerSave = 200;

    public async Task<BiometricIngestSummary> FetchAsync(
        BranchInfo branch, PunchWindow window, PunchRecorder recorder, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(branch);
        ArgumentNullException.ThrowIfNull(window);
        ArgumentNullException.ThrowIfNull(recorder);
        var connection = await support.ActiveConnectionAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        var reply = await gateway.GetPunchDataAsync(
            connection, window.FromDate, window.ToDate, window.Serial, window.ExternalUserId, cancellationToken).ConfigureAwait(false);
        var serverNow = support.Clock.GetCurrentInstant();
        var usable = reply.Items
            .Select(raw => (Raw: raw, Time: BiometricSupport.JsText(raw, "PunchTime")))
            .OrderBy(p => p.Time, StringComparer.Ordinal)
            .Select(p => new DevicePunch(
                p.Raw,
                BiometricSupport.Cut(Input.JsTrim(BiometricSupport.JsText(p.Raw, "DeviceID")), 128),
                BiometricSupport.Cut(Input.JsTrim(BiometricSupport.JsText(p.Raw, "UserID")), 128),
                BiometricSupport.Cut(Input.JsTrim(p.Time), 64)))
            .Where(p => p.Serial.Length > 0 && p.User.Length > 0 && p.Time.Length > 0)
            .ToList();

        // The gateway returns whole days, so a repeated fetch is mostly punches already stored: one indexed read drops
        // them, instead of a few statements for each. The unique index still decides when two runs overlap.
        var stored = usable.Count == 0
            ? new HashSet<(string, string, string)>()
            : await store.StoredPunchesAsync(
                branch.Id, usable.ConvertAll(p => p.Serial), usable.ConvertAll(p => p.User), usable.ConvertAll(p => p.Time), cancellationToken)
                .ConfigureAwait(false);
        var punches = usable.FindAll(p => !stored.Contains((p.Serial, p.User, p.Time)));
        var total = new IngestCounts { Fetched = reply.Items.Count, ReplayedSkipped = usable.Count - punches.Count };
        var batches = punches.Count == 0 && recorder.AuditEmpty ? [[]] : punches.Chunk(PunchesPerSave);
        var first = true;
        foreach (var batch in batches)
        {
            // Each batch has its own audit row; what was fetched and already stored is told once, in the first.
            var counts = first ? new IngestCounts { Fetched = total.Fetched, ReplayedSkipped = total.ReplayedSkipped } : new IngestCounts();
            var skippedBefore = counts.ReplayedSkipped;
            first = false;
            await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    // One ingest per branch at a time, so two runs cannot both admit a member inside the duplicate window.
                    await store.LockIngestAsync(branch.Id, ct).ConfigureAwait(false);
                    await IngestAsync(recorder, branch, [.. batch], counts, serverNow, window.MaxSkewMinutes, ct).ConfigureAwait(false);
                    return true;
                },
                cancellationToken).ConfigureAwait(false);
            total.Inserted += counts.Inserted;
            total.ReplayedSkipped += counts.ReplayedSkipped - skippedBefore;
            total.Admitted += counts.Admitted;
            total.NeedsReview += counts.NeedsReview;
            total.CooldownDuplicates += counts.CooldownDuplicates;
        }

        return new BiometricIngestSummary(
            reply.Message, window.FromDate, window.ToDate, total.Fetched, total.Inserted, total.ReplayedSkipped, total.Admitted,
            total.NeedsReview, total.CooldownDuplicates);
    }

    private sealed record DevicePunch(JsonElement Raw, string Serial, string User, string Time);

    private async Task IngestAsync(
        PunchRecorder recorder, BranchInfo branch, List<DevicePunch> punches, IngestCounts counts, Instant serverNow, int maxSkewMinutes, CancellationToken ct)
    {
        var cooldownMinutes = Math.Max(0, await store.CooldownMinutesAsync(branch.Id, ct).ConfigureAwait(false) ?? 60);
        var revoked = await store.RevokedSerialsAsync(branch.Id, ct).ConfigureAwait(false);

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
                        attendanceId, branch.Id, mapped.MemberId, decision.PunchGymDay, decision.PunchAt, null, recorder.RecordedBy, support.Clock.GetCurrentInstant()),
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
            recorder.Actor,
            ct).ConfigureAwait(false);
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
