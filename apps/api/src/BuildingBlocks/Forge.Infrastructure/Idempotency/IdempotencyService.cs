using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Json;
using Forge.SharedKernel.Problems;

namespace Forge.Infrastructure.Idempotency;

/// <summary>
/// Port of services/idempotency.ts. Same table, scope <c>(branch_id, user_id, key)</c>, request fingerprint
/// <c>sha256(METHOD|/api/v1/path|canonical(payload))</c>, 24-hour replay window and conflict semantics.
/// </summary>
internal sealed class IdempotencyService(
    ISqlExecutor sql,
    IUnitOfWork unitOfWork,
    ICurrentSession currentSession) : IIdempotencyService
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public async Task<IdempotentResponse> ExecuteAsync(
        string? idempotencyKey,
        string method,
        string path,
        object payload,
        Func<CancellationToken, Task<IdempotentResponse>> action,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(action);
        var actor = currentSession.Require();
        var key = idempotencyKey?.Trim();
        if (string.IsNullOrEmpty(key) || key.Length > 128)
        {
            throw new ForgeProblemException(400, ProblemCodes.ValidationError, "A valid Idempotency-Key header is required.");
        }

        var payloadElement = payload is JsonElement element ? element : JsonSerializer.SerializeToElement(payload, Json);
        var fingerprint = AppSecret.Hash($"{method}|{path}|{JsCompatibleJson.Canonical(payloadElement)}");

        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var added = await sql.ExecuteAsync(
                    """
                    INSERT INTO forge.idempotency_records (branch_id,user_id,key,request_hash,status,created_at,expires_at)
                    VALUES ($1,$2,$3,$4,'in_progress',now(),now()+interval '24 hours') ON CONFLICT DO NOTHING
                    """,
                    [actor.BranchId, actor.UserId, key, fingerprint],
                    ct).ConfigureAwait(false);

                // Only a repeated key has an earlier answer to look up.
                var existing = added > 0
                    ? null
                    : await ReadExistingAsync(actor.BranchId, actor.UserId, key, ct).ConfigureAwait(false);
                if (existing is { Current: true } && existing.RequestHash != fingerprint)
                {
                    throw Problem.Conflict("Idempotency-Key reused with a different request payload.", ProblemCodes.IdempotencyConflict);
                }

                if (existing is { Current: true, Status: "completed" })
                {
                    return new IdempotentResponse(existing.ResponseStatus ?? 200, existing.ResponseBody);
                }

                var response = await action(ct).ConfigureAwait(false);
                var body = response.Body is null ? "null" : JsonSerializer.Serialize(response.Body, Json);
                await sql.ExecuteAsync(
                    """
                    UPDATE forge.idempotency_records SET request_hash=$4,status='completed',response_status=$5,
                      response_body=$6::jsonb, expires_at=now()+interval '24 hours'
                    WHERE branch_id=$1 AND user_id=$2 AND key=$3
                    """,
                    [actor.BranchId, actor.UserId, key, fingerprint, response.Status, body],
                    ct).ConfigureAwait(false);
                return response;
            },
            cancellationToken).ConfigureAwait(false);
    }

    private Task<ExistingRecord?> ReadExistingAsync(string branch, string user, string key, CancellationToken ct) =>
        sql.QuerySingleAsync<ExistingRecord>(
            """
            SELECT status,request_hash,response_status,response_body::text,expires_at>now() AS current
            FROM forge.idempotency_records WHERE branch_id=$1 AND user_id=$2 AND key=$3 FOR UPDATE
            """,
            [branch, user, key],
            row => new ExistingRecord(
                row.GetString(0),
                row.GetString(1),
                row.IsDBNull(2) ? null : row.GetInt32(2),
                row.IsDBNull(3) ? null : JsonSerializer.Deserialize<JsonElement>(row.GetString(3)),
                row.GetBoolean(4)),
            ct);

    private sealed record ExistingRecord(string Status, string RequestHash, int? ResponseStatus, JsonElement? ResponseBody, bool Current);
}
