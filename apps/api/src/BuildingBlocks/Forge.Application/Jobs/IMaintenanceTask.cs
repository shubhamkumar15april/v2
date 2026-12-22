namespace Forge.Application.Jobs;

/// <summary>
/// One step of the 15-minute maintenance run (the C# replacement of <c>forge.run_maintenance()</c>, ADR 0004).
/// Modules register their own steps; <c>MaintenanceJob</c> runs them in <see cref="Order"/>. A step owns its
/// transactions and isolates per-branch failures itself, so one bad branch never stops the others.
/// </summary>
public interface IMaintenanceTask
{
    /// <summary>Lower runs first: lifecycle 10, ledger reconciliation 20, expiry clean-up 100.</summary>
    int Order { get; }

    /// <summary>Stable name for logs and metrics.</summary>
    string Name { get; }

    /// <summary>Runs the step; returns the number of records it processed.</summary>
    Task<int> RunAsync(CancellationToken cancellationToken);
}
