namespace Forge.Modules.Health;

/// <summary><c>HealthStatusDto</c> from packages/api-contract/openapi.json.</summary>
public sealed record HealthStatus(string Status, string Database, string Schema, string TimestampUtc);
