using System.Text.Json;
using Forge.Application.Common;
using Forge.Modules.Catalog.Domain;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary>
/// Field rules shared by create and update (<c>upsertTrainer</c>). Validation order: name, specialty, phone, email, status.
/// Omitted or null fields keep the existing value on update.
/// </summary>
internal static class TrainerInput
{
    public const string NotFound = "Trainer not found.";

    public static TrainerRecord Apply(JsonElement input, TrainerRecord? existing, string newId)
    {
        var name = Input.Get(input, "name");
        var specialty = Input.Get(input, "specialty");
        var phone = Input.Get(input, "phone");
        var email = Input.Get(input, "email");
        var status = Input.Get(input, "status");
        return new TrainerRecord(
            existing?.Id ?? newId,
            Input.IsNullish(name) && existing is not null ? existing.Name : Input.RequiredString(name, "name"),
            Input.IsNullish(specialty) ? existing?.Specialty ?? string.Empty : Input.Optional(specialty, "specialty") ?? string.Empty,
            Input.IsNullish(phone) ? existing?.Phone : Input.Optional(phone, "phone", 40),
            Input.IsNullish(email) ? existing?.Email : Input.Optional(email, "email", 320),
            existing is not null && !Input.IsNullish(status) ? Input.Choice(status, "status", CatalogRules.TrainerStatuses) : existing?.Status ?? "active",
            (existing?.Version ?? 0) + 1);
    }
}
