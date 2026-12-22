using System.Text.Encodings.Web;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Modules.Privacy.Application.Exports;

public sealed record ExportMember(string Id, string BranchId, string MemberCode, string FirstName, string LastName, string Phone, string? Email, string Status);

public sealed record PrivacyExportCreated(string Id, string Token, string ExpiresAt);

/// <summary>A CSV file to stream: file name and rows (the endpoint turns it into the download).</summary>
public sealed record CsvFile(string FileName, IReadOnlyList<IReadOnlyList<object?>> Rows);

public interface IPrivacyExportStore
{
    Task<ExportMember?> LockMemberAsync(string branchId, string memberId, CancellationToken cancellationToken);

    Task InsertAsync(string id, ExportMember member, string tokenHash, Instant now, Instant expiresAt, string snapshotJson, CancellationToken cancellationToken);

    /// <summary>The member id and JSON snapshot of a live export, or null.</summary>
    Task<(string MemberId, string SnapshotJson)?> FindAsync(string branchId, string tokenHash, CancellationToken cancellationToken);
}

/// <summary><c>POST /members/{id}/privacy-export</c> (owners): a one-hour, single-member CSV export link.</summary>
public sealed class CreatePrivacyExport(
    ICurrentSession currentSession, IRequestThrottle throttle, IUnitOfWork unitOfWork, IPrivacyExportStore store, IAuditWriter audit, IClock clock)
{
    private static readonly JsonSerializerOptions SnapshotJson = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public async Task<PrivacyExportCreated> ExecuteAsync(string memberId, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        await throttle.HitAsync("privacy-export-create", actor.UserId, 10, ThrottleScope.Global, cancellationToken).ConfigureAwait(false);
        return await unitOfWork.InTransactionAsync(
                async ct =>
                {
                    var member = await store.LockMemberAsync(actor.BranchId, memberId, ct).ConfigureAwait(false)
                        ?? throw Problem.Missing(PrivacyMessages.MemberNotFound);
                    var raw = OpaqueToken.New();
                    var exportId = ForgeId.New("expf");
                    var now = clock.GetCurrentInstant();
                    var expiresAt = now + Duration.FromHours(1);
                    var snapshot = JsonSerializer.Serialize(
                        new[] { member.MemberCode, member.FirstName, member.LastName, member.Phone, member.Email, member.Status }, SnapshotJson);
                    await store.InsertAsync(exportId, member, OpaqueToken.Hash(raw), now, expiresAt, snapshot, ct).ConfigureAwait(false);
                    await audit.WriteAsync("privacy.export_prepared", "member", member.Id, cancellationToken: ct).ConfigureAwait(false);
                    return new PrivacyExportCreated(exportId, raw, JsTimestamp.Format(expiresAt));
                },
                cancellationToken)
            .ConfigureAwait(false);
    }
}

/// <summary><c>GET /privacy-exports/{token}</c> (owners): the export CSV while the link is live.</summary>
public sealed class DownloadPrivacyExport(ICurrentSession currentSession, IRequestThrottle throttle, IPrivacyExportStore store)
{
    private static readonly string[] Header = ["member_code", "first_name", "last_name", "phone", "email", "status"];

    public async Task<CsvFile> ExecuteAsync(string token, CancellationToken cancellationToken)
    {
        var actor = currentSession.Require();
        await throttle.HitAsync("privacy-export-read", actor.BranchId, 10, ThrottleScope.Ip, cancellationToken).ConfigureAwait(false);
        var artifact = await store.FindAsync(actor.BranchId, OpaqueToken.Hash(token ?? string.Empty), cancellationToken).ConfigureAwait(false)
            ?? throw Problem.Missing(PrivacyMessages.ExportUnavailable);
        using var snapshot = JsonDocument.Parse(artifact.SnapshotJson);
        var values = snapshot.RootElement.ValueKind == JsonValueKind.Array
            ? snapshot.RootElement.EnumerateArray().Select(v => v.ValueKind == JsonValueKind.String ? (object?)v.GetString() : v.ValueKind == JsonValueKind.Null ? null : v.GetRawText()).ToList()
            : [];
        return new CsvFile($"forge-member-privacy-{artifact.MemberId}.csv", [Header, values]);
    }
}
