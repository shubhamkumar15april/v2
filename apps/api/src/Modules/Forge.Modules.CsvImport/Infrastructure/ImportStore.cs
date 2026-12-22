using Forge.Application.Abstractions;
using Forge.Modules.CsvImport.Application.Previews;
using NodaTime;

namespace Forge.Modules.CsvImport.Infrastructure;

/// <summary>Statements from the former import functions (20261207000600_csv_import.sql).</summary>
internal sealed class ImportStore(ISqlExecutor sql) : IImportStore
{
    private const string CountryCodeSql = """
        SELECT b.default_country_code
        FROM forge.branches b JOIN forge.user_branches ub ON ub.branch_id=b.id JOIN forge.users u ON u.id=ub.user_id
        WHERE b.id=$1 AND u.id=$2 AND u.status='active' AND NOT u.must_change_password
          AND NOT u.auth_change_pending AND u.role IN ('owner','manager')
        """;

    private const string PhonesInUseSql = """
        SELECT x FROM unnest($2::text[]) x WHERE EXISTS (SELECT 1 FROM forge.members m WHERE m.branch_id=$1 AND m.phone=x)
        """;

    private const string LegacyInUseSql = """
        SELECT x FROM unnest($2::text[]) x
        WHERE EXISTS (SELECT 1 FROM forge.members m WHERE m.branch_id=$1 AND lower(m.legacy_reference)=lower(x))
        """;

    private const string InsertPreviewSql = """
        INSERT INTO forge.import_previews (id,branch_id,created_by,file_hash,total_rows,valid_row_count,parsed_rows,errors,created_at,expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10)
        """;

    private const string LockPreviewSql = """
        SELECT file_hash,expires_at,applied_at IS NOT NULL,valid_row_count,parsed_rows::text
        FROM forge.import_previews WHERE branch_id=$1 AND id=$2 FOR UPDATE
        """;

    private const string InsertMembersSql = """
        INSERT INTO forge.members (id,branch_id,member_code,first_name,last_name,phone,email,notes,legacy_reference,
          status,version,created_at,allow_duplicate_phone)
        SELECT x.id,$1::text,x.code,x.first_name,x.last_name,x.phone,x.email,x.notes,x.legacy,'active',1,$10,false
        FROM unnest($2::text[],$3::text[],$4::text[],$5::text[],$6::text[],$7::text[],$8::text[],$9::text[])
          AS x(id,code,first_name,last_name,phone,email,notes,legacy)
        WHERE NOT EXISTS (SELECT 1 FROM forge.members m WHERE m.branch_id=$1::text
          AND (m.phone=x.phone OR lower(m.legacy_reference)=lower(x.legacy)))
        ON CONFLICT DO NOTHING
        """;

    public Task<string?> CountryCodeAsync(string branchId, string actorUserId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync<string?>(CountryCodeSql, [branchId, actorUserId], row => row.IsDBNull(0) ? null : row.GetString(0), cancellationToken);

    public async Task<IReadOnlySet<string>> PhonesInUseAsync(string branchId, IReadOnlyCollection<string> phones, CancellationToken cancellationToken) =>
        await InUseAsync(PhonesInUseSql, branchId, phones, cancellationToken).ConfigureAwait(false);

    public async Task<IReadOnlySet<string>> LegacyReferencesInUseAsync(string branchId, IReadOnlyCollection<string> legacyReferences, CancellationToken cancellationToken) =>
        await InUseAsync(LegacyInUseSql, branchId, legacyReferences, cancellationToken).ConfigureAwait(false);

    public Task InsertPreviewAsync(NewImportPreview preview, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(preview);
        return sql.ExecuteAsync(
            InsertPreviewSql,
            [
                preview.Id, preview.BranchId, preview.CreatedBy, preview.FileHash, preview.TotalRows, preview.ValidRowCount,
                preview.ParsedRowsJson, preview.ErrorsJson, preview.CreatedAt, preview.ExpiresAt,
            ],
            cancellationToken);
    }

    public Task<StoredImportPreview?> LockPreviewAsync(string branchId, string previewId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync<StoredImportPreview?>(
            LockPreviewSql,
            [branchId, previewId],
            row => new StoredImportPreview(row.GetString(0), row.GetFieldValue<Instant>(1), row.GetBoolean(2), row.GetInt32(3), row.GetString(4)),
            cancellationToken);

    public Task LockFileAsync(string branchId, string fileHash, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtextextended('import:'||$1::text||':'||$2::text,0))", [branchId, fileHash], cancellationToken);

    public async Task<bool> FileAppliedAsync(string branchId, string fileHash, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            "SELECT EXISTS (SELECT 1 FROM forge.import_previews WHERE branch_id=$1 AND file_hash=$2 AND applied_at IS NOT NULL)",
            [branchId, fileHash],
            row => row.GetBoolean(0),
            cancellationToken).ConfigureAwait(false);

    public Task MarkAppliedAsync(string previewId, Instant now, bool keepEarlier, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            keepEarlier
                ? "UPDATE forge.import_previews SET applied_at=coalesce(applied_at,$2) WHERE id=$1"
                : "UPDATE forge.import_previews SET applied_at=$2 WHERE id=$1",
            [previewId, now],
            cancellationToken);

    /// <summary>One statement taking every per-phone lock in phone order (the order the SQL loop used).</summary>
    public Task LockPhonesAsync(string branchId, IReadOnlyCollection<string> phones, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(phones);
        return phones.Count == 0
            ? Task.CompletedTask
            : sql.ExecuteAsync(
                "SELECT pg_advisory_xact_lock(hashtext('phone:'||$1::text||':'||p)) FROM (SELECT DISTINCT p FROM unnest($2::text[]) p ORDER BY p) phones",
                [branchId, phones.ToArray()],
                cancellationToken);
    }

    public async Task<long> ReserveMemberNumbersAsync(string branchId, int count, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
            """
            INSERT INTO forge.member_sequences (branch_id,last_number) VALUES ('*',$1)
              ON CONFLICT (branch_id) DO UPDATE SET last_number=member_sequences.last_number+excluded.last_number
              RETURNING last_number::bigint
            """,
            [count],
            row => row.GetInt64(0),
            cancellationToken).ConfigureAwait(false);

    public Task<int> InsertMembersAsync(string branchId, IReadOnlyList<NewImportedMember> members, Instant now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(members);
        return sql.ExecuteAsync(
            InsertMembersSql,
            [
                branchId,
                members.Select(m => m.Id).ToArray(),
                members.Select(m => m.MemberCode).ToArray(),
                members.Select(m => m.FirstName).ToArray(),
                members.Select(m => m.LastName).ToArray(),
                members.Select(m => m.Phone).ToArray(),
                members.Select(m => m.Email).ToArray(),
                members.Select(m => m.Notes).ToArray(),
                members.Select(m => m.LegacyReference).ToArray(),
                now,
            ],
            cancellationToken);
    }

    private async Task<IReadOnlySet<string>> InUseAsync(string statement, string branchId, IReadOnlyCollection<string> values, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(values);
        if (values.Count == 0)
        {
            return new HashSet<string>(StringComparer.Ordinal);
        }

        var rows = await sql.QueryAsync(statement, [branchId, values.ToArray()], row => row.GetString(0), cancellationToken).ConfigureAwait(false);
        return rows.ToHashSet(StringComparer.Ordinal);
    }
}
