namespace Forge.Application.Abstractions;

/// <summary>
/// Executes a write at most once per <c>Idempotency-Key</c> (port of services/idempotency.ts).
/// Replays return the stored status and body; a key reused with a different payload yields 409 <c>idempotency-conflict</c>.
/// </summary>
public interface IIdempotencyService
{
    Task<IdempotentResponse> ExecuteAsync(
        string? idempotencyKey,
        string method,
        string path,
        object payload,
        Func<CancellationToken, Task<IdempotentResponse>> action,
        CancellationToken cancellationToken = default);
}

/// <summary>A response that can be persisted and replayed. <paramref name="Body"/> is serialized as JSON.</summary>
public sealed record IdempotentResponse(int Status, object? Body, string? Location = null);
