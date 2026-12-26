using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Privacy.Domain;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Privacy.Application.Retention;

/// <summary>
/// <c>POST /retention/confirm-delete</c> (owners, step-up): wipes the assessments of the selected members that are
/// still retention candidates without a legal hold, with a tombstone and an audit row per member
/// (the tombstones in one statement, AR-05).
/// </summary>
public sealed class ConfirmRetentionDelete(
    ICurrentSession currentSession,
    IBranchDirectory branches,
    IOwnerStepUp stepUp,
    IUnitOfWork unitOfWork,
    IPrivacyStore store,
    RetentionCandidates candidates,
    IAuditWriter audit,
    IClock clock)
{
    public async Task<RetentionWipe> ExecuteAsync(JsonElement input, CancellationToken cancellationToken)
    {
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var session = currentSession.Require();
        var memberIds = ReadMemberIds(input);
        await stepUp.VerifyAsync(input, "retention.confirm_delete", cancellationToken).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    await store.LockMembersAsync(branch.Id, memberIds, ct).ConfigureAwait(false);
                    var now = clock.GetCurrentInstant();
                    var today = GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, now));
                    var selected = memberIds.ToHashSet(StringComparer.Ordinal);
                    var eligible = (await candidates.ListAsync(branch.Id, today, ct).ConfigureAwait(false))
                        .Where(c => !c.LegalHold && selected.Contains(c.MemberId))
                        .Select(c => c.MemberId)
                        .ToList();
                    var wiped = eligible.Count == 0 ? [] : await store.WipeAssessmentsAsync(branch.Id, eligible, ct).ConfigureAwait(false);
                    // One tombstone statement for every wiped member; the audit rows join the unit of work's single save.
                    await store.InsertTombstonesAsync(branch.Id, wiped.Select(w => w.MemberId).ToList(), session.UserId, now, ct).ConfigureAwait(false);
                    foreach (var (memberId, count) in wiped)
                    {
                        await audit.WriteAsync(
                                "retention.assessments_deleted", "member", memberId, new Dictionary<string, object?> { ["wipedCount"] = count }, cancellationToken: ct)
                            .ConfigureAwait(false);
                    }

                    return new RetentionWipe(wiped.Sum(w => w.Count));
                },
                cancellationToken)
            .ConfigureAwait(false);
    }

    private static List<string> ReadMemberIds(JsonElement input)
    {
        var raw = Input.Get(input, "memberIds");
        if (raw is not { ValueKind: JsonValueKind.Array } array || array.GetArrayLength() is 0 or > 1000)
        {
            throw Problem.Invalid("Select between 1 and 1000 members.");
        }

        var ids = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var value in array.EnumerateArray())
        {
            var id = Input.RequiredString(value, "memberId", 64);
            if (seen.Add(id))
            {
                ids.Add(id);
            }
        }

        return ids;
    }
}
