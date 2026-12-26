using System.Text.Json;
using System.Text.Json.Serialization;
using Forge.SharedKernel.Problems;

namespace Forge.Application.Common;

/// <summary>
/// The optional details of a member or an enquiry (<c>details</c> on forge.members and forge.leads). Fields that were not
/// given are left out of the stored object and read back as null.
/// </summary>
public sealed record PersonDetails(
    string? DateOfBirth,
    string? Gender,
    string? Address,
    string? RelativeName,
    string? RelativeRelation,
    string? EmergencyName,
    string? EmergencyRelation,
    string? EmergencyPhone,
    string? Goal)
{
    private const string EarliestBirth = "1900-01-01";

    private static readonly string[] Genders = ["female", "male", "other"];

    private static readonly JsonSerializerOptions Stored = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    private static readonly PersonDetails None = new(null, null, null, null, null, null, null, null, null);

    [JsonIgnore]
    public bool IsEmpty => this == None;

    /// <summary>
    /// Checks the <c>details</c> of a request; null when they were left out, which changes nothing.
    /// <paramref name="today"/> is the branch's current day.
    /// </summary>
    public static PersonDetails? Read(JsonElement? raw, string today, string defaultCountryCode)
    {
        if (raw is not { } input || Input.IsNullish(raw))
        {
            return null;
        }

        Input.RequireObject(input);
        var dateOfBirth = Input.IsTruthy(Input.Get(input, "dateOfBirth")) ? Input.Day(Input.Get(input, "dateOfBirth"), "dateOfBirth") : null;
        if (dateOfBirth is not null
            && (string.CompareOrdinal(dateOfBirth, EarliestBirth) < 0 || string.CompareOrdinal(dateOfBirth, today) > 0))
        {
            throw Problem.Invalid("Date of birth must be in the past.");
        }

        return new PersonDetails(
            dateOfBirth,
            Input.IsTruthy(Input.Get(input, "gender")) ? Input.Choice(Input.Get(input, "gender"), "gender", Genders) : null,
            Text(input, "address", 300),
            Text(input, "relativeName", 120),
            Text(input, "relativeRelation", 40),
            Text(input, "emergencyName", 120),
            Text(input, "emergencyRelation", 40),
            Phone(Text(input, "emergencyPhone", 80), defaultCountryCode),
            Text(input, "goal", 200));
    }

    /// <summary>Reads the stored object; null while the database is still waiting for the column.</summary>
    public static PersonDetails? FromStored(string? json) =>
        json is null ? null : JsonSerializer.Deserialize<PersonDetails>(json, Stored);

    public string ToStored() => JsonSerializer.Serialize(this, Stored);

    private static string? Text(JsonElement input, string field, int limit) => Input.Optional(Input.Get(input, field), field, limit);

    private static string? Phone(string? value, string defaultCountryCode)
    {
        if (value is null)
        {
            return null;
        }

        return PhoneInput.TryNormalize(value, defaultCountryCode, out var e164)
            ? e164
            : throw Problem.Invalid("The emergency contact's mobile number is not valid.");
    }
}
