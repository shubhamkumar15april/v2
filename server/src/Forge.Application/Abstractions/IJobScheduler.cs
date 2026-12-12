using System.Linq.Expressions;

namespace Forge.Application.Abstractions;

/// <summary>Enqueues background jobs executed by Forge.Worker (Hangfire).</summary>
public interface IJobScheduler
{
    /// <summary>Enqueues a fire-and-forget job and returns its id.</summary>
    string Enqueue<TJob>(Expression<Func<TJob, Task>> methodCall)
        where TJob : class;
}
