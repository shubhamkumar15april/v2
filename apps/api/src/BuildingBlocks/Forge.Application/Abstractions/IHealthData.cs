namespace Forge.Application.Abstractions;

/// <summary>The row a health envelope is bound to (its AAD).</summary>
public sealed record HealthRecordKey(string BranchId, string MemberId, string AssessmentId);

/// <summary>Decrypted assessment content.</summary>
public sealed record HealthPayload(string MeasuresJson, string? Notes);

/// <summary>
/// The <c>frg_hd1</c> field envelope for <c>forge.assessments.measures</c> (health-crypto.ts; docs/architecture/security.md §6).
/// </summary>
public interface IHealthData
{
    /// <summary>The jsonb text to store in <c>measures</c> (the <c>notes</c> column must then be NULL).</summary>
    string Seal(HealthPayload payload, HealthRecordKey record);

    /// <summary>Decrypts an envelope, or returns a legacy plaintext row (or one that fails to decrypt) as stored.</summary>
    HealthPayload Open(string measuresText, string? notes, HealthRecordKey record);
}
