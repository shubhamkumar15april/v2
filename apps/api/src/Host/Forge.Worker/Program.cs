using Forge.Application;
using Forge.Application.Jobs;
using Forge.Infrastructure;
using Forge.Infrastructure.Jobs;
using Forge.Infrastructure.Observability;
using Forge.Infrastructure.Options;
using Forge.Worker;
using Hangfire;
using Serilog;

Log.Logger = new LoggerConfiguration()
    .WriteTo.Console(new Serilog.Formatting.Compact.RenderedCompactJsonFormatter())
    .CreateLogger();

try
{
    var builder = WebApplication.CreateBuilder(args);
    builder.Services.AddSerilog(
        (services, logger) => logger
            .ReadFrom.Configuration(builder.Configuration)
            .ReadFrom.Services(services)
            .Enrich.FromLogContext()
            .Enrich.WithProperty("Service", "forge-worker"),
        writeToProviders: true);
    builder.Services.AddHostedService<Forge.Infrastructure.Capacity.CapacityMonitorService>();
    builder.Services.AddForgeObservability(builder.Configuration, "forge-worker");

    var jobs = builder.Configuration.GetSection(WorkerJobsOptions.SectionName).Get<WorkerJobsOptions>() ?? new WorkerJobsOptions();
    if (!jobs.Dashboard.Enabled)
    {
        // Jobs never authenticate users; only the dashboard needs the Supabase session check.
        builder.Configuration[$"{ForgeOptions.SectionName}:Supabase:RequireAuthBinding"] = "false";
    }

    // The worker does everything as forge_jobs: its SQL (lifecycle, reconciliation, clean-up) uses the jobs login.
    var jobsConnection = builder.Configuration[$"{ForgeOptions.SectionName}:Database:Jobs"];
    if (!string.IsNullOrWhiteSpace(jobsConnection))
    {
        builder.Configuration[$"{ForgeOptions.SectionName}:Database:Runtime"] = jobsConnection;
    }

    builder.Services.AddForgeApplication();
    builder.Services.AddForgeInfrastructure(builder.Configuration);
    builder.Services.AddForgeSystemScope();
    foreach (var module in WorkerModules.All)
    {
        module.AddServices(builder.Services);
    }
    builder.Services.AddAuthorization();
    // Hangfire uses ASP.NET Core antiforgery for dashboard actions (delete, requeue) when it is registered.
    builder.Services.AddAntiforgery();

    var database = builder.Configuration.GetSection($"{ForgeOptions.SectionName}:Database").Get<DatabaseOptions>() ?? new DatabaseOptions();
    builder.Services.AddHangfire(c => c.UseForgeStorage(database, prepareSchema: true));
    builder.Services.AddHangfireServer(options =>
    {
        options.ServerName = $"forge-worker:{Environment.MachineName}";
        options.Queues = ["critical", "default", "integrations", "privacy"];
        options.WorkerCount = Math.Clamp(jobs.WorkerCount, 1, 64);
        options.ShutdownTimeout = TimeSpan.FromSeconds(55);
    });
    builder.Services.AddHealthChecks();

    var app = builder.Build();
    app.UseSerilogRequestLogging();
    app.MapHealthChecks("/healthz");

    if (jobs.Dashboard.Enabled)
    {
        app.UseHangfireDashboard(jobs.Dashboard.Path, new DashboardOptions
        {
            DashboardTitle = "Forge jobs",
            AsyncAuthorization = [new ForgeDashboardAuthorizationFilter()],
            IsReadOnlyFunc = ForgeDashboardAuthorizationFilter.IsReadOnly,
            DisplayStorageConnectionString = false,
        });
    }

    var recurring = app.Services.GetRequiredService<IRecurringJobManager>();
    if (jobs.Maintenance.Enabled)
    {
        recurring.AddOrUpdate<MaintenanceJob>(
            MaintenanceJob.RecurringJobId,
            "critical",
            job => job.RunAsync(CancellationToken.None),
            MaintenanceJob.Cron,
            new RecurringJobOptions { TimeZone = TimeZoneInfo.Utc });
        app.Logger.LogInformation("Recurring job {JobId} scheduled ({Cron} UTC)", MaintenanceJob.RecurringJobId, MaintenanceJob.Cron);
    }
    else
    {
        recurring.RemoveIfExists(MaintenanceJob.RecurringJobId);
        app.Logger.LogWarning("Recurring job {JobId} is disabled (Forge:Jobs:Maintenance:Enabled=false); pg_cron remains responsible", MaintenanceJob.RecurringJobId);
    }

    ScheduleRecurringTasks(app, recurring, jobs);

    await app.RunAsync().ConfigureAwait(false);
}
catch (Exception ex) when (ex is not HostAbortedException)
{
    Log.Fatal(ex, "Forge worker terminated unexpectedly");
    throw;
}
finally
{
    await Log.CloseAndFlushAsync().ConfigureAwait(false);
}

static void ScheduleRecurringTasks(WebApplication app, IRecurringJobManager recurring, WorkerJobsOptions jobs)
{
    using var scope = app.Services.CreateScope();
    foreach (var task in scope.ServiceProvider.GetServices<IRecurringTask>())
    {
        var taskId = task.Id;
        if (jobs.Recurring.TryGetValue(taskId, out var options) && options.Enabled)
        {
            recurring.AddOrUpdate<RecurringTaskJob>(
                taskId,
                task.Queue,
                job => job.RunAsync(taskId, CancellationToken.None),
                task.Cron,
                new RecurringJobOptions { TimeZone = TimeZoneInfo.Utc });
            app.Logger.LogInformation("Recurring job {JobId} scheduled ({Cron} UTC, queue {Queue})", taskId, task.Cron, task.Queue);
        }
        else
        {
            recurring.RemoveIfExists(taskId);
            app.Logger.LogInformation("Recurring job {JobId} is disabled (Forge:Jobs:Recurring:{JobId}:Enabled=false)", taskId, taskId);
        }
    }
}

/// <summary>Entry point marker for <c>WebApplicationFactory</c> integration tests.</summary>
public partial class Program;
