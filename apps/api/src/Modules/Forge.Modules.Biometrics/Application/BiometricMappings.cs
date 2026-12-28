using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Biometrics.Application;

/// <summary>Member-to-device-user mappings: list, enroll, resync, remove and the branch-wide reconcile (biometrics.ts).</summary>
public sealed partial class BiometricMappings(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IRequestThrottle throttle,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IMemberLifecycle lifecycle,
    IBiometricGateway gateway,
    IBiometricStore store,
    IKeysetCursorCodec cursors,
    IMemberBiometricSync doors,
    BiometricSupport support)
{
    private static readonly string[] SyncStatuses = ["pending", "synced", "failed", "suspended", "revoked"];

    /// <summary><c>GET /integrations/biometrics/mappings</c>: latest change first, one signed keyset page at a time.</summary>
    public async Task<BiometricMappingList> ListAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("serial", "memberId", "status", "q", "cursor", "limit");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var serial = BiometricSupport.OptionalQuery(query.Get("serial"), "serial", 128);
        var memberId = BiometricSupport.OptionalQuery(query.Get("memberId"), "memberId", 64);
        var rawStatus = query.Get("status");
        var status = string.IsNullOrEmpty(rawStatus) ? null : Input.Choice(BiometricSupport.Element(rawStatus), "status", SyncStatuses);
        var pattern = cursors.IlikePattern(query.Get("q"));
        var pageSize = Input.Limit(query.Get("limit"), 50);
        var filterKey = cursors.FilterKey("biometric-mappings", serial, memberId, status, pattern);
        var after = cursors.Decode<BiometricMappingCursor>(query.Get("cursor"), filterKey);
        var rows = await store.MappingsAsync(new BiometricMappingFilter(branch.Id, serial, memberId, status, pattern), after, pageSize + 1, cancellationToken)
            .ConfigureAwait(false);
        var page = cursors.Finalize(rows.ToList(), pageSize, filterKey, row => new BiometricMappingCursor(row.UpdatedAt, row.Id));
        return new BiometricMappingList(await support.WithAccessAsync(branch, page.Items, cancellationToken).ConfigureAwait(false), page.NextCursor);
    }

    public async Task<BiometricMappingEnrolled> EnrollAsync(JsonElement input, CancellationToken cancellationToken)
    {
        currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var memberId = Input.RequiredString(Input.Get(input, "memberId"), "memberId", 64);
        var serial = Input.RequiredString(Input.Get(input, "serial"), "serial", 128);
        var requestedUserId = Input.Optional(Input.Get(input, "externalUserId"), "externalUserId", 64);
        var cardNumber = Input.Optional(Input.Get(input, "cardNumber"), "cardNumber", 64);

        await support.VerifyDeviceAsync(branch.Id, serial, cancellationToken).ConfigureAwait(false);
        var connection = await support.ActiveConnectionAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        var state = await support.MemberStateAsync(branch, memberId, cancellationToken).ConfigureAwait(false);
        if (state.MemberStatus == "anonymized")
        {
            throw Problem.Conflict("Anonymized members cannot be enrolled onto biometric hardware.");
        }

        var externalUserId = requestedUserId ?? state.MemberCode;
        if (!DeviceUserId().IsMatch(externalUserId))
        {
            throw Problem.Invalid("externalUserId may only contain letters, numbers, '-' or '_'.");
        }

        var now = support.Clock.GetCurrentInstant();
        var mappingId = await unitOfWork.InTransactionAsync(
            async ct =>
            {
                if (await store.DeviceUserTakenAsync(branch.Id, serial, externalUserId, memberId, ct).ConfigureAwait(false))
                {
                    throw Problem.Conflict($"Device user ID \"{externalUserId}\" is already assigned to another member on {serial}.");
                }

                // Enrolled here before under another number: that number must stop opening the door.
                await doors.QueueRemovalsAsync(
                    branch.Id, await store.OtherDeviceUsersAsync(branch.Id, serial, memberId, externalUserId, ct).ConfigureAwait(false), ct)
                    .ConfigureAwait(false);
                var id = await store.UpsertMappingAsync(ForgeId.New("bm"), branch.Id, memberId, serial, externalUserId, cardNumber, now, ct)
                    .ConfigureAwait(false);
                await audit.WriteAsync(
                    "biometric.member_mapped",
                    "biometric_member_mapping",
                    id,
                    new Dictionary<string, object?> { ["memberId"] = memberId, ["serial"] = serial, ["externalUserId"] = externalUserId },
                    cancellationToken: ct).ConfigureAwait(false);
                return id;
            },
            cancellationToken).ConfigureAwait(false);

        var outcome = await support.SyncMappingAsync(
            connection, branch, new MappingTarget(mappingId, memberId, serial, externalUserId, cardNumber), cancellationToken).ConfigureAwait(false);
        var saved = await support.MappingAsync(branch, mappingId, cancellationToken).ConfigureAwait(false);
        if (outcome.Problem is { } problem)
        {
            throw problem;
        }

        return new BiometricMappingEnrolled(saved, outcome.Ok, outcome.Ok && outcome.Eligible);
    }

    public async Task<BiometricMappingSaved> ResyncAsync(string idParam, CancellationToken cancellationToken)
    {
        currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var mappingId = Input.RequiredString(BiometricSupport.Element(idParam), "id", 64);
        var mapping = await support.MappingAsync(branch, mappingId, cancellationToken).ConfigureAwait(false);
        if (mapping.DeviceRevokedAt is not null)
        {
            throw Problem.Invalid("Biometric device credential has been revoked.");
        }

        var connection = await support.ActiveConnectionAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        var outcome = await support.SyncMappingAsync(
            connection,
            branch,
            new MappingTarget(mapping.Id, mapping.MemberId, mapping.DeviceSerial, mapping.ExternalUserId, mapping.CardNumber),
            cancellationToken).ConfigureAwait(false);
        await audit.WriteAsync(
            "biometric.member_resynced",
            "biometric_member_mapping",
            mapping.Id,
            new Dictionary<string, object?> { ["memberId"] = mapping.MemberId, ["serial"] = mapping.DeviceSerial, ["ok"] = outcome.Ok },
            cancellationToken: cancellationToken).ConfigureAwait(false);
        if (outcome.Problem is { } problem)
        {
            throw problem;
        }

        return new BiometricMappingSaved(await support.MappingAsync(branch, mapping.Id, cancellationToken).ConfigureAwait(false));
    }

    public async Task<BiometricMappingDeleted> RemoveAsync(string idParam, QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow("force");
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var mappingId = Input.RequiredString(BiometricSupport.Element(idParam), "id", 64);
        var force = query.Get("force") == "true";
        var mapping = await support.MappingAsync(branch, mappingId, cancellationToken).ConfigureAwait(false);
        var offDevice = false;
        if (!force)
        {
            var connector = await store.ConnectorAsync(branch.Id, forUpdate: false, cancellationToken).ConfigureAwait(false);
            if (connector is { Enabled: true } && mapping.DeviceRevokedAt is null)
            {
                await gateway.DeleteUserAsync(support.Connection(branch.Id, connector), mapping.ExternalUserId, mapping.DeviceSerial, cancellationToken)
                    .ConfigureAwait(false);
                offDevice = true;
            }
        }

        // F-14: the delete and its audit row commit together (the gateway call above stays outside the transaction).
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                if (!offDevice)
                {
                    // Forced, or no gateway to ask: the person is still on the device, so the job takes them off when it can.
                    await doors.QueueRemovalsAsync(branch.Id, [new BiometricDeviceUser(mapping.DeviceSerial, mapping.ExternalUserId)], ct)
                        .ConfigureAwait(false);
                }

                await store.DeleteMappingAsync(branch.Id, mapping.Id, ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "biometric.member_removed",
                    "biometric_member_mapping",
                    mapping.Id,
                    new Dictionary<string, object?> { ["memberId"] = mapping.MemberId, ["serial"] = mapping.DeviceSerial, ["force"] = force },
                    cancellationToken: ct).ConfigureAwait(false);
                return new BiometricMappingDeleted(true, mapping.Id);
            },
            cancellationToken).ConfigureAwait(false);
    }

    public async Task<BiometricReconcileSummary> ReconcileAllAsync(CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        await throttle.HitAsync("bio-reconcile-all", branch.Id, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var connection = await support.ActiveConnectionAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, support.Clock.GetCurrentInstant()));

        // One gateway call per mapping is inherent; at most 250 per run, oldest first.
        var mappings = await store.ReconcileTargetsAsync(branch.Id, cancellationToken).ConfigureAwait(false);
        int synced = 0, failed = 0;
        foreach (var mapping in mappings)
        {
            await lifecycle.ReconcileAsync(branch.Id, mapping.MemberId, today, branch.TimeZone, cancellationToken).ConfigureAwait(false);
            var outcome = await support.SyncMappingAsync(connection, branch, mapping, cancellationToken).ConfigureAwait(false);
            if (outcome.Ok)
            {
                synced += 1;
            }
            else
            {
                failed += 1;
            }
        }

        await audit.WriteAsync(
            "biometric.branch_reconciled",
            "branch",
            actor.BranchId,
            new Dictionary<string, object?> { ["total"] = mappings.Count, ["synced"] = synced, ["failed"] = failed },
            cancellationToken: cancellationToken).ConfigureAwait(false);
        return new BiometricReconcileSummary(mappings.Count, synced, failed);
    }

    [GeneratedRegex(@"^[A-Za-z0-9_-]{1,64}\z")]
    private static partial Regex DeviceUserId();
}
