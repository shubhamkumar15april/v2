using System.Text.Json;
using System.Text.RegularExpressions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Organization.Application.Branches;

/// <summary>
/// <c>branchProfileInput()</c> (admin.ts): the invoice profile of a PATCH /settings body, read after the branch
/// fields. Absent or null keeps the saved value, a blank string clears it; same order and messages.
/// </summary>
public static partial class BranchProfileInput
{
    public static BranchProfile Read(JsonElement body, BranchProfile fallback)
    {
        ArgumentNullException.ThrowIfNull(fallback);
        var address = Field(body, "address", fallback.Address, 500);
        var upiVpa = Field(body, "upiVpa", fallback.UpiVpa, 255);
        if (upiVpa is not null && !UpiVpaPattern().IsMatch(upiVpa))
        {
            throw Problem.Invalid("Invalid UPI ID.");
        }

        var upiPayeeName = Field(body, "upiPayeeName", fallback.UpiPayeeName, 100);
        return new BranchProfile(address, upiVpa, upiPayeeName);
    }

    private static string? Field(JsonElement body, string property, string? fallback, int limit)
    {
        var value = Input.Get(body, property);
        if (Input.IsNullish(value))
        {
            return fallback;
        }

        if (value is { ValueKind: JsonValueKind.String } text && Input.JsTrim(JsonStrings.Read(text)).Length == 0)
        {
            return null;
        }

        return Input.RequiredString(value, property, limit);
    }

    /// <summary>A UPI ID (VPA): a handle, then @ and the payment app's bank handle (admin.ts <c>UPI_VPA_PATTERN</c>).</summary>
    [GeneratedRegex(@"^[A-Za-z0-9][A-Za-z0-9._-]{0,199}@[A-Za-z][A-Za-z0-9.-]{1,49}\z")]
    private static partial Regex UpiVpaPattern();
}
