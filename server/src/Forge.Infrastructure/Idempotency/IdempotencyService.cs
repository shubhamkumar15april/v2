using System.Data.Common;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Infrastructure.Crypto;
using Forge.Infrastructure.Json;
using Forge.Infrastructure.Persistence;
using Forge.SharedKernel.Problems;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Npgsql;
using NpgsqlTypes;

namespace Forge.Infrastructure.Idempotency;

/// <summary>
/// Port of services/idempotency.ts. Same table, scope <c>(branch_id, user_id, key)</c>, request fingerprint
/// <c>sha256(METHOD|/api/v1/path|canonical(payload))</c>, 24-hour replay window and conflict semantics.
/// </summary>
internal sealed class IdempotencyService(
    ForgeDbContext db,
    ForgeUnitOfWork unitOfWork,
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
                await ExecuteAsync(
                    """
                    INSERT INTO forge.idempotency_records (branch_id,user_id,key,request_hash,status,created_at,expires_at)
                    VALUES (@branch,@user,@key,@hash,'in_progress',now(),now()+interval '24 hours') ON CONFLICT DO NOTHING
                    """,
                    ct,
                    ("branch", actor.BranchId),
                    ("user", actor.UserId),
                    ("key", key),
                    ("hash", fingerprint)).ConfigureAwait(false);

                var existing = await ReadExistingAsync(actor.BranchId, actor.UserId, key, ct).ConfigureAwait(false);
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
                await ExecuteAsync(
                    """
                    UPDATE forge.idempotency_records SET request_hash=@hash,status='completed',response_status=@status,
                      response_body=@body::jsonb, expires_at=now()+interval '24 hours'
                    WHERE branch_id=@branch AND user_id=@user AND key=@key
                    """,
                    ct,
                    ("branch", actor.BranchId),
                    ("user", actor.UserId),
                    ("key", key),
                    ("hash", fingerprint),
                    ("status", response.Status),
                    ("body", body)).ConfigureAwait(false);
                return response;
            },
            cancellationToken).ConfigureAwait(false);
    }

    private async Task ExecuteAsync(string sql, CancellationToken ct, params (string Name, object Value)[] parameters)
    {
        await using var command = await CreateCommandAsync(sql, parameters, ct).ConfigureAwait(false);
        await command.ExecuteNonQueryAsync(ct).ConfigureAwait(false);
    }

    private async Task<ExistingRecord?> ReadExistingAsync(string branch, string user, string key, CancellationToken ct)
    {
        await using var command = await CreateCommandAsync(
            """
            SELECT status,request_hash,response_status,response_body::text,expires_at>now() AS current
            FROM forge.idempotency_records WHERE branch_id=@branch AND user_id=@user AND key=@key FOR UPDATE
            """,
            [("branch", branch), ("user", user), ("key", key)],
            ct).ConfigureAwait(false);
        await using var reader = await command.ExecuteReaderAsync(ct).ConfigureAwait(false);
        if (!await reader.ReadAsync(ct).ConfigureAwait(false))
        {
            return null;
        }

        JsonElement? body = reader.IsDBNull(3) ? null : JsonDocument.Parse(reader.GetString(3)).RootElement.Clone();
        return new ExistingRecord(
            reader.GetString(0),
            reader.GetString(1),
            reader.IsDBNull(2) ? null : reader.GetInt32(2),
            body,
            reader.GetBoolean(4));
    }

    private async Task<DbCommand> CreateCommandAsync(string sql, (string Name, object Value)[] parameters, CancellationToken ct)
    {
        var connection = db.Database.GetDbConnection();
        if (connection.State != System.Data.ConnectionState.Open)
        {
            await db.Database.OpenConnectionAsync(ct).ConfigureAwait(false);
        }

        var command = connection.CreateCommand();
        command.CommandText = sql;
        command.Transaction = db.Database.CurrentTransaction?.GetDbTransaction();
        foreach (var (name, value) in parameters)
        {
            command.Parameters.Add(new NpgsqlParameter(name, value is string ? NpgsqlDbType.Text : NpgsqlDbType.Integer) { Value = value });
        }

        return command;
    }

    private sealed record ExistingRecord(string Status, string RequestHash, int? ResponseStatus, JsonElement? ResponseBody, bool Current);
}
