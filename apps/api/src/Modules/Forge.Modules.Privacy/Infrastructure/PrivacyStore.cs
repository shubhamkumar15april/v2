using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Privacy.Application.Exports;
using Forge.Modules.Privacy.Application.Retention;
using Forge.SharedKernel.Identifiers;
using NodaTime;

namespace Forge.Modules.Privacy.Infrastructure;

/// <summary>privacy.ts SQL, verbatim except that <c>forge.retention_candidates()</c> is inlined (ADR 0004).</summary>
internal sealed class PrivacyStore(ISqlExecutor sql) : IPrivacyStore, IPrivacyExportStore
{
    private const string DueSql = $"""
        SELECT member_id,member_code,display_name,last_end,assessment_count,legal_hold
        FROM ({RetentionStore.CandidatesSql}) c
        WHERE $3::text IS NULL OR (member_code,member_id) > ($3::text,$4::text)
        ORDER BY member_code,member_id LIMIT $5
        """;

    private const string WipeSql = """
        WITH removed AS (
          UPDATE forge.assessments a SET measures='{}',notes=NULL,deleted_at=now()
          WHERE a.branch_id=$1 AND a.member_id=ANY($2::text[]) AND a.deleted_at IS NULL
          RETURNING a.member_id
        )
        SELECT member_id,count(*)::int AS count FROM removed GROUP BY member_id ORDER BY member_id
        """;

    private const string MemberSql = """
        SELECT m.id,m.branch_id,m.member_code::text,m.first_name,m.last_name,m.phone,m.email,m.status
        FROM forge.members m WHERE m.id=$1 AND m.branch_id=$2 FOR UPDATE OF m
        """;

    private const string FindExportSql = """
        SELECT member_id,snapshot::text FROM forge.export_artifacts WHERE branch_id=$1 AND token_hash=$2
          AND expires_at>now() AND deleted_at IS NULL AND snapshot IS NOT NULL
        """;

    public async Task<IReadOnlyList<RetentionDueItem>> ListDueAsync(
        string branchId, LocalDate lastEndCutoff, RetentionDueCursor? after, int take, CancellationToken cancellationToken) =>
        await sql.QueryAsync(
                DueSql,
                [branchId, lastEndCutoff.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture), after?.MemberCode, after?.MemberId, take],
                row => new RetentionDueItem(
                    row.GetString(0), row.GetString(1), row.GetString(2), row.IsDBNull(3) ? null : row.GetString(3), row.GetInt32(4), row.GetBoolean(5)),
                cancellationToken)
            .ConfigureAwait(false);

    public async Task<bool> LockMemberAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        await LockExportMemberAsync(branchId, memberId, cancellationToken).ConfigureAwait(false) is not null;

    public Task LockMembersAsync(string branchId, IReadOnlyList<string> memberIds, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            "SELECT id FROM forge.members WHERE branch_id=$1 AND id=ANY($2::text[]) ORDER BY id FOR UPDATE",
            [branchId, memberIds.ToArray()],
            row => row.GetString(0),
            cancellationToken);

    public Task InsertLegalHoldAsync(string id, string branchId, string memberId, string reason, string userId, Instant now, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "INSERT INTO forge.legal_holds (id,branch_id,member_id,reason,active,created_by,created_at) VALUES ($1,$2,$3,$4,true,$5,$6)",
            [id, branchId, memberId, reason, userId, now],
            cancellationToken);

    public async Task<IReadOnlyList<(string MemberId, int Count)>> WipeAssessmentsAsync(
        string branchId, IReadOnlyList<string> memberIds, CancellationToken cancellationToken) =>
        await sql.QueryAsync(WipeSql, [branchId, memberIds.ToArray()], row => (row.GetString(0), row.GetInt32(1)), cancellationToken).ConfigureAwait(false);

    public Task InsertTombstonesAsync(string branchId, IReadOnlyList<string> memberIds, string userId, Instant now, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(memberIds);
        return memberIds.Count == 0
            ? Task.CompletedTask
            : sql.ExecuteAsync(
                """
                INSERT INTO forge.privacy_action_tombstones (id,branch_id,target_type,target_id,action_type,effective_at,reason_code,created_by,created_at)
                SELECT t.id,$1,'member',t.member_id,'retention_wipe_assessments',$2,'retention_3y_policy',$3,$2
                FROM unnest($4::text[],$5::text[]) AS t(id,member_id)
                """,
                [branchId, now, userId, memberIds.Select(_ => ForgeId.New("tmb")).ToArray(), memberIds.ToArray()],
                cancellationToken);
    }

    Task<ExportMember?> IPrivacyExportStore.LockMemberAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        LockExportMemberAsync(branchId, memberId, cancellationToken);

    public Task InsertAsync(string id, ExportMember member, string tokenHash, Instant now, Instant expiresAt, string snapshotJson, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            """
            INSERT INTO forge.export_artifacts (id,branch_id,member_id,token_hash,content_type,created_at,expires_at,snapshot)
            VALUES ($1,$2,$3,$4,'text/csv',$5,$6,$7::jsonb)
            """,
            [id, member.BranchId, member.Id, tokenHash, now, expiresAt, snapshotJson],
            cancellationToken);

    public async Task<(string MemberId, string SnapshotJson)?> FindAsync(string branchId, string tokenHash, CancellationToken cancellationToken)
    {
        var rows = await sql.QueryAsync(FindExportSql, [branchId, tokenHash], row => (row.GetString(0), row.GetString(1)), cancellationToken).ConfigureAwait(false);
        return rows.Count == 0 ? null : rows[0];
    }

    private async Task<ExportMember?> LockExportMemberAsync(string branchId, string memberId, CancellationToken cancellationToken)
    {
        var rows = await sql.QueryAsync(
                MemberSql,
                [memberId, branchId],
                row => new ExportMember(
                    row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetString(4), row.GetString(5),
                    row.IsDBNull(6) ? null : row.GetString(6), row.GetString(7)),
                cancellationToken)
            .ConfigureAwait(false);
        return rows.Count == 0 ? null : rows[0];
    }
}
