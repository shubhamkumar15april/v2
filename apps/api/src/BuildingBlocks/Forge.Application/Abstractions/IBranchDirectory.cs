namespace Forge.Application.Abstractions;

/// <summary>Reads the session's branch (<c>branch()</c> in features/branches.ts): currency, time zone and policies.</summary>
public interface IBranchDirectory
{
    /// <summary>The current session's branch; 404 "Branch not found." when it no longer exists.</summary>
    Task<BranchInfo> CurrentAsync(CancellationToken cancellationToken);
}

public sealed record BranchInfo(
    string Id,
    string Name,
    string TimeZone,
    string Currency,
    string DefaultCountryCode,
    int FinancialYearStartMonth,
    bool IsDefault,
    int Version);
