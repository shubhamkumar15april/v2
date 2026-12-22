using Forge.Application.Abstractions;
using Forge.Application.Common;

namespace Forge.Modules.Organization.Application.Settings;

/// <summary>GET /settings (management), with the branch version as ETag.</summary>
public sealed class GetSettings(ICurrentSession currentSession, SettingsReader reader)
{
    public Task<BranchSettings> ExecuteAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        return reader.ReadAsync(currentSession.Require().BranchId, cancellationToken);
    }
}
