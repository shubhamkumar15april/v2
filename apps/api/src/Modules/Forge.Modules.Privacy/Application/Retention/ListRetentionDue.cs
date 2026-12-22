using Forge.Application.Abstractions;
using Forge.Modules.Privacy.Domain;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Privacy.Application.Retention;

/// <summary><c>GET /retention/due</c> (owners): retention candidates for the branch's gym day, by member code, at most 500.</summary>
public sealed class ListRetentionDue(IBranchDirectory branches, IPrivacyStore store, IClock clock)
{
    public async Task<RetentionDuePage> ExecuteAsync(CancellationToken cancellationToken)
    {
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var today = GymCalendar.ParseDate(GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant()));
        return new RetentionDuePage(await store.ListDueAsync(branch.Id, RetentionPolicy.LastEndCutoff(today), cancellationToken).ConfigureAwait(false));
    }
}
