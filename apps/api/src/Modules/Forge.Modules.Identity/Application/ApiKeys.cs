using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modularity;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Identity;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Identity.Application;

/// <summary>Limits an owner can choose within. Equal to <c>rules</c> in features/api-keys.ts.</summary>
internal static class ApiKeyRules
{
    public const string Prefix = "frg_key_";
    public const int PerMinute = 60;
    public const int MaxPerMinute = 600;
    public const int PerDay = 10_000;
    public const int MaxPerDay = 100_000;
    public const int Days = 365;
    public const int Active = 20;
}

/// <summary>Port of features/api-keys.ts: keys for the public API, made, rotated and revoked by an Owner.</summary>
public sealed class ApiKeys(
    IApiKeyStore store,
    PublicApiScopes scopes,
    ISecretHasher secrets,
    ICurrentSession currentSession,
    IOwnerStepUp stepUp,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IClock clock)
{
    public async Task<ApiKeyList> ListAsync(QueryValues query, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        return new ApiKeyList(
            await store.ListAsync(currentSession.Require().BranchId, ct).ConfigureAwait(false),
            scopes.All.Select(s => new ApiScope(s.Key, s.Value)).ToList());
    }

    /// <summary>The key is in this answer only. No Idempotency-Key: that would store the answer, and the key with it.</summary>
    public async Task<ApiKeyIssued> CreateAsync(JsonElement body, CancellationToken ct)
    {
        var actor = currentSession.Require();
        Input.RequireObject(body);
        var name = Input.RequiredString(Input.Get(body, "name"), "name", 100);
        var chosen = ChosenScopes(Input.Get(body, "scopes"));
        var perMinute = Chosen(body, "requestsPerMinute", ApiKeyRules.PerMinute, ApiKeyRules.MaxPerMinute);
        var perDay = Chosen(body, "requestsPerDay", ApiKeyRules.PerDay, ApiKeyRules.MaxPerDay);
        var days = Chosen(body, "expiresInDays", ApiKeyRules.Days, ApiKeyRules.Days);
        await stepUp.VerifyAsync(body, "api_key.create", ct).ConfigureAwait(false);
        var secret = ApiKeyRules.Prefix + secrets.NewToken();
        var id = ForgeId.New("ak");
        await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    await store.LockAsync(actor.BranchId, tx).ConfigureAwait(false);
                    if (await store.CountActiveAsync(actor.BranchId, tx).ConfigureAwait(false) >= ApiKeyRules.Active)
                    {
                        throw Problem.Conflict($"A branch can have {ApiKeyRules.Active} API keys. Revoke one that is no longer used.");
                    }

                    var now = clock.GetCurrentInstant();
                    await store.InsertAsync(
                            new NewApiKey(id, actor.BranchId, name, Hint(secret), secrets.Hash(secret), chosen, perMinute, perDay, now + Duration.FromDays(days), actor.UserId, now), tx)
                        .ConfigureAwait(false);
                    await audit.WriteAsync(
                            "api_key.created", "api_key", id,
                            new Dictionary<string, object?> { ["name"] = name, ["scopes"] = string.Join(',', chosen) },
                            cancellationToken: tx)
                        .ConfigureAwait(false);
                    return true;
                },
                ct)
            .ConfigureAwait(false);
        return new ApiKeyIssued(await ReadAsync(actor, id, ct).ConfigureAwait(false), secret);
    }

    /// <summary>A new key with the same name, scopes and limits. The old one can go on working for a while.</summary>
    public async Task<ApiKeyIssued> RotateAsync(string id, JsonElement body, CancellationToken ct)
    {
        var actor = currentSession.Require();
        Input.RequireObject(body);
        var hours = Chosen(body, "keepOldForHours", 24, 72, min: 0);
        await stepUp.VerifyAsync(body, "api_key.rotate", ct).ConfigureAwait(false);
        var secret = ApiKeyRules.Prefix + secrets.NewToken();
        await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var key = await store.LockKeyAsync(actor.BranchId, id, tx).ConfigureAwait(false) ?? throw Problem.Missing("API key not found.");
                    if (!key.Active)
                    {
                        throw Problem.Conflict("This API key has expired or was revoked. Create a new one.");
                    }

                    await store.RotateAsync(actor.BranchId, id, secrets.Hash(secret), Hint(secret), hours, tx).ConfigureAwait(false);
                    await audit.WriteAsync(
                            "api_key.rotated", "api_key", id, new Dictionary<string, object?> { ["keepOldForHours"] = hours }, cancellationToken: tx)
                        .ConfigureAwait(false);
                    return true;
                },
                ct)
            .ConfigureAwait(false);
        return new ApiKeyIssued(await ReadAsync(actor, id, ct).ConfigureAwait(false), secret);
    }

    /// <summary>Stops a key at once. No password is asked: stopping a leaked key must be quick. Repeating it changes nothing.</summary>
    public async Task<ApiKeyItem> RevokeAsync(string id, CancellationToken ct)
    {
        var actor = currentSession.Require();
        await unitOfWork.InTransactionAsync(
                async tx =>
                {
                    var key = await store.LockKeyAsync(actor.BranchId, id, tx).ConfigureAwait(false) ?? throw Problem.Missing("API key not found.");
                    if (!key.Revoked)
                    {
                        await store.RevokeAsync(actor.BranchId, id, tx).ConfigureAwait(false);
                        await audit.WriteAsync("api_key.revoked", "api_key", id, cancellationToken: tx).ConfigureAwait(false);
                    }

                    return true;
                },
                ct)
            .ConfigureAwait(false);
        return await ReadAsync(actor, id, ct).ConfigureAwait(false);
    }

    public CurrentApiKey Current(QueryValues query)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var session = currentSession.Require();
        var key = session.ApiKey ?? throw Problem.Unauthenticated();
        return new CurrentApiKey(
            key.Id, key.Name, key.Scopes, key.RequestsPerMinute, key.RequestsPerDay, key.RequestsToday, session.BranchId, session.BranchName,
            session.BranchCurrency, session.BranchTimeZone, JsTimestamp.Format(session.ExpiresAt));
    }

    private async Task<ApiKeyItem> ReadAsync(AuthenticatedSession actor, string id, CancellationToken ct) =>
        await store.FindAsync(actor.BranchId, id, ct).ConfigureAwait(false) ?? throw Problem.Missing("API key not found.");

    private string[] ChosenScopes(JsonElement? value)
    {
        if (Input.IsNullish(value))
        {
            return [];
        }

        if (value!.Value.ValueKind != JsonValueKind.Array)
        {
            throw Problem.Invalid("scopes must be a list.");
        }

        var chosen = value.Value.EnumerateArray().Select(s => s.ValueKind == JsonValueKind.String ? s.GetString()! : string.Empty).ToList();
        return chosen.All(scopes.All.ContainsKey)
            ? chosen.Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray()
            : throw Problem.Invalid("scopes holds a scope that does not exist.");
    }

    private static int Chosen(JsonElement body, string field, int fallback, int max, int min = 1)
    {
        var value = Input.Get(body, field);
        return Input.IsNullish(value) ? fallback : (int)Input.WholeNumber(value, field, min, max);
    }

    private static string Hint(string secret) => secret[..(ApiKeyRules.Prefix.Length + 4)];
}
