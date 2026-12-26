using System.Text.Json;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Leads.Application.Leads;

/// <summary>
/// <c>writeLead()</c> field rules. Validation order: firstName, lastName, phone (normalized against the branch's
/// default calling code), email, source, followUpOn, details. Omitted or null fields keep the current value on update.
/// </summary>
internal static class LeadInput
{
    public sealed record Values(string FirstName, string LastName, string Phone, string? Email, string Source, string? FollowUpOn, PersonDetails? Details);

    public static Values Read(JsonElement input, LeadRecord? current, string defaultCountryCode, string today)
    {
        var firstName = Input.Get(input, "firstName");
        var lastName = Input.Get(input, "lastName");
        var phone = Input.Get(input, "phone");
        var email = Input.Get(input, "email");
        var source = Input.Get(input, "source");
        var followUpOn = Input.Get(input, "followUpOn");

        var first = Input.IsNullish(firstName) && current is not null ? current.FirstName : Input.RequiredString(firstName, "firstName", 100);
        var last = Input.IsNullish(lastName) && current is not null ? current.LastName : Input.RequiredString(lastName, "lastName", 100);
        var normalized = Input.IsNullish(phone) && current is not null ? current.Phone : PhoneInput.Normalize(phone, defaultCountryCode);
        if (string.IsNullOrEmpty(normalized))
        {
            throw Problem.Invalid("A valid phone number is required.");
        }

        return new Values(
            first,
            last,
            normalized,
            Input.IsNullish(email) ? current?.Email : Input.Optional(email, "email", 256),
            Input.IsNullish(source) ? current?.Source ?? "walk_in" : Input.Optional(source, "source", 64) ?? "walk_in",
            Input.IsNullish(followUpOn) ? current?.FollowUpOn : Input.IsTruthy(followUpOn) ? Input.Day(followUpOn, "followUpOn") : null,
            PersonDetails.Read(Input.Get(input, "details"), today, defaultCountryCode));
    }
}
