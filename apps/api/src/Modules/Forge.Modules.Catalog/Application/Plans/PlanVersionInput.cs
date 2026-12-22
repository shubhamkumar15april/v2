using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Catalog.Domain;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Catalog.Application.Plans;

/// <summary>
/// <c>newPlanVersion()</c>: reads the branch, then validates currency, durationDays, priceMinor, maxFreezeDays and
/// effectiveFrom in that order. The first version defaults currency to the branch's and effectiveFrom to today's gym day.
/// </summary>
internal static class PlanVersionInput
{
    private static readonly JsonElement Zero = JsonSerializer.SerializeToElement(0);

    public static async Task<PlanVersionCreated> ReadAsync(
        JsonElement input, string planId, int versionNo, bool initial, IBranchDirectory branches, IClock clock, CancellationToken cancellationToken)
    {
        var branch = await branches.CurrentAsync(cancellationToken).ConfigureAwait(false);
        var rawCurrency = Input.Get(input, "currency");
        var currency = Input.IsNullish(rawCurrency) && initial
            ? branch.Currency
            : Input.RequiredString(rawCurrency, "currency", 3).ToUpperInvariant();
        if (!CatalogRules.IsCurrencyCode(currency))
        {
            throw Problem.Invalid("Currency must be a 3-letter ISO code.");
        }

        var durationDays = Input.WholeNumber(Input.Get(input, "durationDays"), "durationDays", 1, CatalogRules.MaxDays);
        var priceMinor = Input.WholeNumber(Input.Get(input, "priceMinor"), "priceMinor");
        var freezeAllowed = Input.Get(input, "freezeAllowed")?.ValueKind == JsonValueKind.True;
        var rawMaxFreeze = Input.Get(input, "maxFreezeDays");
        var maxFreezeDays = Input.WholeNumber(Input.IsNullish(rawMaxFreeze) ? Zero : rawMaxFreeze, "maxFreezeDays", 0, CatalogRules.MaxDays);
        var rawEffectiveFrom = Input.Get(input, "effectiveFrom");
        var effectiveFrom = initial && !Input.IsTruthy(rawEffectiveFrom)
            ? GymCalendar.GymDay(branch.TimeZone, clock.GetCurrentInstant())
            : Input.Day(rawEffectiveFrom, "effectiveFrom");
        return new PlanVersionCreated(
            ForgeId.New("pv"), planId, versionNo, durationDays, priceMinor, currency, freezeAllowed, maxFreezeDays, effectiveFrom);
    }
}
