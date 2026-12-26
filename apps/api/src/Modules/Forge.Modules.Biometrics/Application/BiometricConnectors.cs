using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Problems;

namespace Forge.Modules.Biometrics.Application;

/// <summary>GET and PUT /integrations/biometrics: the branch's TimeWatch iDMS connector and its devices.</summary>
public sealed class BiometricConnectors(
    ICurrentSession currentSession,
    IRequestThrottle throttle,
    IOwnerStepUp stepUp,
    IUnitOfWork unitOfWork,
    IAuditWriter audit,
    IProviderConnectivity secrets,
    IBiometricGateway gateway,
    IBiometricStore store)
{
    public async Task<BiometricState> StateAsync(QueryValues query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        query.Allow();
        var actor = currentSession.Require();
        return await ReadStateAsync(actor.BranchId, cancellationToken).ConfigureAwait(false);
    }

    public async Task<BiometricState> UpsertAsync(Func<CancellationToken, Task<JsonElement>> readBody, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(readBody);
        var actor = currentSession.Require();
        await throttle.HitAsync("bio-connector-write", actor.BranchId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        var input = await readBody(cancellationToken).ConfigureAwait(false);
        var allowLanHttp = Input.Get(input, "allowLanHttp") is { ValueKind: JsonValueKind.True };
        var enabled = Input.Get(input, "enabled") is not { ValueKind: JsonValueKind.False };
        var baseUrl = gateway.NormalizeBaseUrl(Input.RequiredString(Input.Get(input, "baseUrl"), "baseUrl", 500), allowLanHttp);
        var rawApiKey = Input.Optional(Input.Get(input, "apiKey"), "apiKey", 300);
        var apiKey = rawApiKey is null ? null : secrets.AssertStrongSecret(rawApiKey, 12, "Biometric gateway API key");

        // This connector opens doors: pointing it at another gateway needs the same Owner re-check as the payment one.
        await stepUp.VerifyAsync(input, "biometric.connector.update", cancellationToken).ConfigureAwait(false);

        return await unitOfWork.InTransactionAsync(
            async ct =>
            {
                var existing = await store.ConnectorAsync(actor.BranchId, forUpdate: true, ct).ConfigureAwait(false);
                if (existing is null && apiKey is null)
                {
                    throw Problem.Invalid("An API key secret is required when setting up the biometric gateway for the first time.");
                }

                var aad = $"biometric:{actor.BranchId}";
                await store.UpsertConnectorAsync(
                    new ConnectorWrite(
                        actor.BranchId,
                        baseUrl,
                        apiKey is null ? existing!.Ciphertext : secrets.ProtectSecret(apiKey, aad),
                        apiKey is null ? existing!.Mask : secrets.MaskSecret(apiKey),
                        allowLanHttp,
                        enabled,
                        (existing?.Version ?? 0) + 1,
                        actor.UserId),
                    ct).ConfigureAwait(false);
                await audit.WriteAsync(
                    "biometric.connector_updated",
                    "branch",
                    actor.BranchId,
                    new Dictionary<string, object?>
                    {
                        ["provider"] = "timewatch_idms",
                        ["enabled"] = enabled,
                        ["allowLanHttp"] = allowLanHttp,
                        ["keyRotated"] = rawApiKey is not null,
                    },
                    cancellationToken: ct).ConfigureAwait(false);
                return await ReadStateAsync(actor.BranchId, ct).ConfigureAwait(false);
            },
            cancellationToken).ConfigureAwait(false);
    }

    private async Task<BiometricState> ReadStateAsync(string branchId, CancellationToken cancellationToken)
    {
        var connector = await store.ConnectorAsync(branchId, forUpdate: false, cancellationToken).ConfigureAwait(false);
        var devices = await store.DevicesAsync(branchId, cancellationToken).ConfigureAwait(false);
        return new BiometricState(
            connector is null
                ? null
                : new BiometricConnectorItem(
                    connector.Provider,
                    connector.BaseUrl,
                    connector.Mask,
                    connector.AllowLanHttp,
                    connector.Enabled,
                    connector.LastTestedAt,
                    connector.LastError,
                    connector.Version,
                    connector.UpdatedAt),
            devices);
    }
}
