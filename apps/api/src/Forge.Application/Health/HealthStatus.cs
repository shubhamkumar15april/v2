namespace Forge.Application.Health;

/// <summary><c>HealthStatusDto</c> from docs/openapi.json.</summary>
public sealed record HealthStatus(string Status, string Database, string TimestampUtc);
