namespace Forge.Infrastructure.Persistence;

/// <summary>
/// Marks an entity mapped to an append-only table. <see cref="AppendOnlyGuardInterceptor"/> rejects any tracked
/// update or delete before it reaches PostgreSQL (where the grants would reject it anyway).
/// </summary>
public interface IAppendOnly;
