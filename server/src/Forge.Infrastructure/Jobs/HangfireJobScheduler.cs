using System.Linq.Expressions;
using Forge.Application.Abstractions;
using Hangfire;

namespace Forge.Infrastructure.Jobs;

/// <summary><see cref="IJobScheduler"/> backed by Hangfire client APIs (the API only enqueues; Forge.Worker executes).</summary>
internal sealed class HangfireJobScheduler(IBackgroundJobClient client) : IJobScheduler
{
    public string Enqueue<TJob>(Expression<Func<TJob, Task>> methodCall)
        where TJob : class => client.Enqueue(methodCall);
}
