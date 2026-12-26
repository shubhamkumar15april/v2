using System.Text.Json;
using Forge.Application.Common;

namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary>Field rules of a trainer (<c>createTrainer</c>, <c>updateTrainer</c>). Validation order: name, specialty, phone, email.</summary>
internal static class TrainerInput
{
    public static TrainerRecord Read(JsonElement input, string id) =>
        new(
            id,
            Input.RequiredString(Input.Get(input, "name"), "name"),
            Input.Optional(Input.Get(input, "specialty"), "specialty") ?? string.Empty,
            Input.Optional(Input.Get(input, "phone"), "phone", 40),
            Input.Optional(Input.Get(input, "email"), "email", 320),
            "active",
            1);

    /// <summary>Omitted or null fields keep their value; an empty specialty, phone or email clears it.</summary>
    public static TrainerRecord ReadChanges(JsonElement input, TrainerRecord current)
    {
        var name = Input.Get(input, "name");
        var specialty = Input.Get(input, "specialty");
        var phone = Input.Get(input, "phone");
        var email = Input.Get(input, "email");
        return current with
        {
            Name = Input.IsNullish(name) ? current.Name : Input.RequiredString(name, "name"),
            Specialty = Input.IsNullish(specialty) ? current.Specialty : Input.Optional(specialty, "specialty") ?? string.Empty,
            Phone = Input.IsNullish(phone) ? current.Phone : Input.Optional(phone, "phone", 40),
            Email = Input.IsNullish(email) ? current.Email : Input.Optional(email, "email", 320),
            Version = current.Version + 1,
        };
    }
}
