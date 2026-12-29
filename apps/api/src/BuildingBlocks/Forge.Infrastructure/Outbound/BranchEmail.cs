using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Infrastructure.Outbound;

/// <inheritdoc />
internal sealed class BranchEmail(ISqlExecutor sql, IProviderConnectivity connectivity, IClock clock) : IBranchEmail
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public async Task<bool> SendNowAsync(
        string branchId, string recipient, string templateKey, IReadOnlyDictionary<string, object?> payload, CancellationToken cancellationToken)
    {
        var gateway = await sql.QuerySingleAsync<(string Provider, string Endpoint, string Secret)?>(
                """
                SELECT provider,endpoint_url,secret_ciphertext FROM forge.provider_connectors
                WHERE branch_id=$1::text AND category='messaging' AND enabled AND endpoint_url IS NOT NULL AND secret_ciphertext IS NOT NULL
                """,
                [branchId],
                row => (row.GetString(0), row.GetString(1), row.GetString(2)),
                cancellationToken)
            .ConfigureAwait(false);
        if (gateway is not var (provider, endpoint, ciphertext))
        {
            return false;
        }

        try
        {
            var secret = connectivity.UnprotectSecret(ciphertext, $"provider:{branchId}:messaging");
            await connectivity.AssertSafeTargetAsync(endpoint, cancellationToken).ConfigureAwait(false);
            var body = JsonSerializer.Serialize(new { jobId = ForgeId.New("msg"), channel = "email", recipient, templateKey, payload }, Json);
            var timestamp = clock.GetCurrentInstant().ToUnixTimeSeconds().ToString(CultureInfo.InvariantCulture);
            await connectivity.DeliverAsync(new MessagingDelivery(endpoint, provider, secret, body, timestamp), cancellationToken).ConfigureAwait(false);
            return true;
        }
        catch (Exception failure) when (failure is MessagingDeliveryException or ForgeProblemException)
        {
            return false;
        }
    }
}
