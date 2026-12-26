using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Organization.Domain;

namespace Forge.Modules.Organization.Application.Preferences;

/// <summary>
/// Workspace preferences (admin.ts <c>getPreferences</c>, <c>putPreferences</c>, <c>resetPreferences</c>): one JSON
/// object per branch (owners write it through <c>PATCH /settings</c>) and an optional personal override per user.
/// </summary>
public sealed class WorkspacePreferenceService(ICurrentSession currentSession, IOrganizationStore store, IUnitOfWork unitOfWork, IAuditWriter audit)
{
    public async Task<MyPreferences> GetMineAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        return await MineAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>Saves the user's own layout; <c>preferencesJson: null</c> returns them to the branch defaults.</summary>
    public async Task<MyPreferences> PutMineAsync(JsonElement body, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var raw = Input.Get(Input.RequireObject(body), "preferencesJson");
        if (raw is { ValueKind: JsonValueKind.Null })
        {
            return await ResetMineAsync(cancellationToken).ConfigureAwait(false);
        }

        var value = Input.JsonObjectString(raw, "preferencesJson");
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                await store.WriteSettingAsync(actor.BranchId, WorkspacePreferenceKeys.Personal(actor.UserId), value, actor.UserId, ct)
                    .ConfigureAwait(false);
                await audit.WriteAsync("preferences.user_updated", "user", actor.UserId, cancellationToken: ct).ConfigureAwait(false);
                return await MineAsync(ct).ConfigureAwait(false);
            },
            cancellationToken).ConfigureAwait(false);
    }

    private async Task<MyPreferences> ResetMineAsync(CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                if (await store.DeleteSettingAsync(actor.BranchId, WorkspacePreferenceKeys.Personal(actor.UserId), ct).ConfigureAwait(false))
                {
                    await audit.WriteAsync("preferences.user_reset", "user", actor.UserId, cancellationToken: ct).ConfigureAwait(false);
                }

                return await MineAsync(ct).ConfigureAwait(false);
            },
            cancellationToken).ConfigureAwait(false);
    }

    private async Task<MyPreferences> MineAsync(CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        var personalKey = WorkspacePreferenceKeys.Personal(actor.UserId);
        var values = await store.SettingsAsync(actor.BranchId, [WorkspacePreferenceKeys.Branch, personalKey], cancellationToken).ConfigureAwait(false);
        var branchJson = values.GetValueOrDefault(WorkspacePreferenceKeys.Branch) ?? "{}";
        var personal = values.GetValueOrDefault(personalKey);
        return new MyPreferences(actor.BranchId, actor.UserId, personal is not null, branchJson, personal ?? branchJson);
    }
}
