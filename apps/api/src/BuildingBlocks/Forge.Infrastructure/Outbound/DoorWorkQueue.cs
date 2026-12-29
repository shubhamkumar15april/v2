using System.Threading.Channels;
using Forge.Application.Abstractions;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Forge.Infrastructure.Outbound;

/// <summary>What a finished save leaves to do at the door: update one member, or take these users off.</summary>
internal sealed record DoorWork(string BranchId, string? MemberId, IReadOnlyList<BiometricDeviceUser> Removals);

/// <summary>
/// Door updates of the API, done after the answer has gone out (<c>afterResponse()</c> in services/after-response.ts). It
/// lives in memory only, and may lose work: the records already say who may enter, and the job <c>forge-door-access</c>
/// corrects every door that does not match them. A branch always uses the same lane, so its updates keep their order and a
/// silent gateway holds up one lane at most.
/// </summary>
internal sealed partial class DoorWorkQueue(IServiceScopeFactory scopes, ILogger<DoorWorkQueue> logger) : BackgroundService
{
    private const int Lanes = 8;

    /// <summary>Per lane. More than this waiting means a gateway is down, and the job finishes the rest.</summary>
    internal const int LaneCapacity = 200;

    private readonly Channel<DoorWork>[] _lanes =
        [.. Enumerable.Range(0, Lanes).Select(_ => Channel.CreateBounded<DoorWork>(new BoundedChannelOptions(LaneCapacity) { SingleReader = true }))];

    /// <summary>Never waits. False when the lane is full: the job does it.</summary>
    public bool Add(DoorWork work)
    {
        var lane = _lanes[(uint)StringComparer.Ordinal.GetHashCode(work.BranchId) % Lanes];
        if (lane.Writer.TryWrite(work))
        {
            return true;
        }

        LogFull(logger, work.BranchId);
        return false;
    }

    protected override Task ExecuteAsync(CancellationToken stoppingToken) =>
        Task.WhenAll(_lanes.Select(lane => WorkAsync(lane.Reader, stoppingToken)));

    private async Task WorkAsync(ChannelReader<DoorWork> lane, CancellationToken cancellationToken)
    {
        await foreach (var work in lane.ReadAllAsync(cancellationToken).ConfigureAwait(false))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                using var _ = scope.ServiceProvider.GetRequiredService<ISystemSession>().ActAs("door-access", work.BranchId);
                await scope.ServiceProvider.GetRequiredService<IDataScope>().LimitToAsync(DataScope.ForBranch(work.BranchId), cancellationToken).ConfigureAwait(false);
                var doors = scope.ServiceProvider.GetRequiredService<MemberBiometricSync>();
                if (work.MemberId is { } memberId)
                {
                    await doors.SyncBestEffortAsync(memberId, cancellationToken).ConfigureAwait(false);
                }

                await doors.DeleteBestEffortAsync(work.Removals, cancellationToken).ConfigureAwait(false);
            }
#pragma warning disable CA1031 // One failed update never stops the lane.
            catch (Exception ex) when (!cancellationToken.IsCancellationRequested)
#pragma warning restore CA1031
            {
                LogFailed(logger, ex, work.BranchId);
            }
        }
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "Too many door updates are waiting; forge-door-access does this one for branch {BranchId}.")]
    private static partial void LogFull(ILogger logger, string branchId);

    [LoggerMessage(Level = LogLevel.Warning, Message = "A door update failed for branch {BranchId}.")]
    private static partial void LogFailed(ILogger logger, Exception exception, string branchId);
}

/// <summary>The API's <see cref="IMemberBiometricSync"/>: hands the door work over, so a save never waits for a door.</summary>
internal sealed class QueuedMemberBiometricSync(ICurrentSession session, DoorWorkQueue queue, MemberBiometricSync doors) : IMemberBiometricSync
{
    public Task SyncBestEffortAsync(string memberId, CancellationToken cancellationToken)
    {
        queue.Add(new DoorWork(session.Require().BranchId, memberId, []));
        return Task.CompletedTask;
    }

    public Task QueueRemovalsAsync(string branchId, IReadOnlyList<BiometricDeviceUser> users, CancellationToken cancellationToken) =>
        doors.QueueRemovalsAsync(branchId, users, cancellationToken);

    public Task DeleteBestEffortAsync(IReadOnlyList<BiometricDeviceUser> users, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(users);
        if (users.Count > 0)
        {
            queue.Add(new DoorWork(session.Require().BranchId, null, users));
        }

        return Task.CompletedTask;
    }
}
