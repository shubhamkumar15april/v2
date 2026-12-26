namespace Forge.Modules.Catalog.Application.Trainers;

/// <summary>A trainer as listed and created; the version is also the ETag.</summary>
public sealed record TrainerRecord(string Id, string Name, string Specialty, string? Phone, string? Email, string Status, int Version);

public sealed record TrainerPage(IReadOnlyList<TrainerRecord> Items, string? NextCursor);

/// <summary>Keyset of the trainer list: name, then id.</summary>
public sealed record TrainerCursor(string Name, string Id);

/// <summary>One availability window; times are JavaScript ISO timestamps.</summary>
public sealed record AvailabilityWindow(string Id, string StartsAt, string EndsAt);

/// <summary><c>GET /trainers/{id}</c>: the trainer plus its availability.</summary>
public sealed record TrainerDetail(
    string Id, string Name, string Specialty, string? Phone, string? Email, string Status, int Version, IReadOnlyList<AvailabilityWindow> Availability);
