using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Organization.Application.Branches;
using Forge.Modules.Organization.Domain;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Organization.Application.Settings;

/// <summary>
/// PATCH /settings (owners, If-Match on the branch version): branch fields, the invoice profile, then policies (numeric limits checked),
/// then workspace preferences, one audit row, and the settings as they now stand. A new UPI ID or payee name takes the
/// Owner's own password first: they decide who receives the desk's QR payments.
/// </summary>
public sealed class UpdateSettings(
    ICurrentSession currentSession,
    IOrganizationStore store,
    BranchEditor editor,
    SettingsReader reader,
    IUnitOfWork unitOfWork,
    IOwnerStepUp stepUp,
    IAuditWriter audit)
{
    public async Task<BranchSettings> ExecuteAsync(QueryValues query, string? ifMatch, JsonElement body, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var actor = currentSession.Require();
        Input.RequireObject(body);
        var payeeConfirmed = await ConfirmPayeeChangeAsync(actor.BranchId, ifMatch, body, cancellationToken).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var branch = await store.BranchAsync(actor.BranchId, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Branch not found.");
                EntityVersion.Match(ifMatch, branch.Version);
                var changedFields = await editor.SaveAsync(branch, body, payeeConfirmed, ct).ConfigureAwait(false);
                if (Present(body, "policiesJson") is { } policies)
                {
                    var raw = Input.JsonObjectString(policies, "policiesJson");
                    using (var proposed = JsonDocument.Parse(raw))
                    {
                        foreach (var (key, maximum) in BranchPolicies.Limits)
                        {
                            if (proposed.RootElement.TryGetProperty(key, out var value))
                            {
                                Input.WholeNumber(value, key, 0, maximum);
                            }
                        }
                    }

                    await store.WriteSettingAsync(branch.Id, "policies", raw, actor.UserId, ct).ConfigureAwait(false);
                }

                if (Present(body, "preferencesJson") is { } preferences)
                {
                    var raw = Input.JsonObjectString(preferences, "preferencesJson");
                    await store.WriteSettingAsync(branch.Id, WorkspacePreferenceKeys.Branch, raw, actor.UserId, ct).ConfigureAwait(false);
                }

                if (Present(body, "policiesJson") is not null) changedFields.Add("policies");
                if (Present(body, "preferencesJson") is not null) changedFields.Add("preferences");
                await audit.WriteAsync(
                        "settings.updated", "branch", branch.Id, new Dictionary<string, object?> { ["changedFields"] = changedFields }, cancellationToken: ct)
                    .ConfigureAwait(false);
                query.Allow();
                return await reader.ReadAsync(branch.Id, ct).ConfigureAwait(false);
            },
            cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// <c>confirmPayeeChange()</c> (admin.ts): the password check runs before the save's transaction, after the same checks
    /// in the same order. True when a payee change was confirmed.
    /// </summary>
    private async Task<bool> ConfirmPayeeChangeAsync(string branchId, string? ifMatch, JsonElement body, CancellationToken cancellationToken)
    {
        if (Present(body, "upiVpa") is null && Present(body, "upiPayeeName") is null)
        {
            return false;
        }

        var branch = await store.BranchAsync(branchId, forUpdate: false, cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing("Branch not found.");
        EntityVersion.Match(ifMatch, branch.Version);
        if (!await editor.ChangesPayeeAsync(branch, body, cancellationToken).ConfigureAwait(false))
        {
            return false;
        }

        await stepUp.VerifyAsync(body, "branch.payment_payee", cancellationToken).ConfigureAwait(false);
        return true;
    }

    private static JsonElement? Present(JsonElement body, string property) =>
        Input.Get(body, property) is { } value && !Input.IsNullish(value) ? value : null;
}
