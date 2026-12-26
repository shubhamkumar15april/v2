using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Organization.Application.Branches;

/// <summary>
/// <c>changesPayee()</c> and <c>saveBranchFields()</c> (branch-admin.ts): the branch fields and invoice profile of a body,
/// shared by PATCH /settings and PATCH /branches/{id}.
/// </summary>
public sealed class BranchEditor(IOrganizationStore store)
{
    /// <summary>Whether saving the body would change who the desk's QR payments go to. Makes the save's checks, in order.</summary>
    public async Task<bool> ChangesPayeeAsync(BranchInfo branch, JsonElement body, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(branch);
        if (Input.IsNullish(Input.Get(body, "upiVpa")) && Input.IsNullish(Input.Get(body, "upiPayeeName")))
        {
            return false;
        }

        BranchInput.Read(body, branch);
        var profile = await store.BranchProfileAsync(branch.Id, ct).ConfigureAwait(false);
        return PayeeChanged(profile, BranchProfileInput.Read(body, profile));
    }

    /// <summary>Saves on the locked row and moves its version on by one; returns the names of the fields that changed.</summary>
    public async Task<List<string>> SaveAsync(BranchInfo branch, JsonElement body, bool payeeConfirmed, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(branch);
        var next = BranchInput.Read(body, branch);
        var profile = await store.BranchProfileAsync(branch.Id, ct).ConfigureAwait(false);
        var nextProfile = BranchProfileInput.Read(body, profile);
        if (!payeeConfirmed && PayeeChanged(profile, nextProfile))
        {
            // The saved payee moved between the check above and this lock: ask again rather than save unconfirmed.
            throw new ForgeProblemException(
                403, ProblemCodes.StepUpRequired, "Enter your current Owner password to authorize this sensitive action.");
        }

        if (next.Name != branch.Name)
        {
            await store.LockAsync("forge-branch-names", ct).ConfigureAwait(false);
            if (await store.BranchNameTakenAsync(next.Name, branch.Id, ct).ConfigureAwait(false))
            {
                throw Problem.Conflict("A branch with this name already exists.");
            }
        }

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
        if (nextProfile.Address != profile.Address) changedFields.Add("address");
        if (nextProfile.UpiVpa != profile.UpiVpa) changedFields.Add("upiVpa");
        if (nextProfile.UpiPayeeName != profile.UpiPayeeName) changedFields.Add("upiPayeeName");
        await store.UpdateBranchAsync(branch.Id, next, nextProfile, ct).ConfigureAwait(false);
        return changedFields;
    }

    private static bool PayeeChanged(BranchProfile from, BranchProfile to) =>
        from.UpiVpa != to.UpiVpa || from.UpiPayeeName != to.UpiPayeeName;
}
