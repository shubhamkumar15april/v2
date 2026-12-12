using Forge.Application.Abstractions;
using Microsoft.EntityFrameworkCore;

namespace Forge.Infrastructure.Persistence;

/// <summary><c>SELECT 1</c> over the runtime connection (registry.ts health route).</summary>
internal sealed class DatabaseHealthProbe(ForgeDbContext db) : IDatabaseHealthProbe
{
    public async Task CheckAsync(CancellationToken cancellationToken) =>
        await db.Database.ExecuteSqlRawAsync("SELECT 1", cancellationToken).ConfigureAwait(false);
}
