using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Organization.Application.Branches;
using Forge.Modules.Organization.Domain;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Organization.Application.Settings;

/// <summary>
/// PATCH /settings (owners, If-Match on the branch version): branch fields, then policies (numeric limits checked),
/// then workspace preferences, one audit row, and the settings as they now stand.
/// </summary>
public sealed class UpdateSettings(
    ICurrentSession currentSession,
    IOrganizationStore store,
    SettingsReader reader,
    IUnitOfWork unitOfWork,
    IAuditWriter audit)
{
    public async Task<BranchSettings> ExecuteAsync(QueryValues query, string? ifMatch, JsonElement body, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var actor = currentSession.Require();
        Input.RequireObject(body);
        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var branch = await store.BranchAsync(actor.BranchId, forUpdate: true, ct).ConfigureAwait(false)
                    ?? throw Problem.Missing("Branch not found.");
                EntityVersion.Match(ifMatch, branch.Version);
                var next = BranchInput.Read(body, branch);
                if (next.Currency != branch.Currency && await store.HasFinancialRecordsAsync(branch.Id, ct).ConfigureAwait(false))
                {
                    throw Problem.Conflict("Currency cannot change after invoices or payments are recorded.", "currency-locked");
                }

                var changedFields = new List<string>();
                if (next.Name != branch.Name) changedFields.Add("name");
                if (next.TimeZone != branch.TimeZone) changedFields.Add("timeZone");
                if (next.Currency != branch.Currency) changedFields.Add("currency");
                if (next.DefaultCountryCode != branch.DefaultCountryCode) changedFields.Add("defaultCountryCode");
                if (next.FinancialYearStartMonth != branch.FinancialYearStartMonth) changedFields.Add("financialYearStartMonth");
                await store.UpdateBranchAsync(branch.Id, next, ct).ConfigureAwait(false);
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

    private static JsonElement? Present(JsonElement body, string property) =>
        Input.Get(body, property) is { } value && !Input.IsNullish(value) ? value : null;
}
