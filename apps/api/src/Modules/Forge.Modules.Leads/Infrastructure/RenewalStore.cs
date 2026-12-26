using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Leads.Application.Renewals;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Leads.Infrastructure;

/// <summary>SQL from leads.ts (renewals window and follow-ups).</summary>
internal sealed class RenewalStore(ISqlExecutor sql) : IRenewalStore
{
    private const string ListSql = """
        SELECT s.id AS "membershipId",m.id AS "memberId",m.member_code AS "memberCode",
          m.first_name||' '||m.last_name AS "memberName",s.start_date AS "startDate",s.end_date AS "endDate",s.status,
          CASE WHEN f.id IS NOT NULL THEN jsonb_build_object('id',f.id,'outcome',f.outcome,'note',f.note,'followUpOn',f.follow_up_on)
            END AS "openFollowUp"
        FROM forge.memberships s JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
        LEFT JOIN forge.renewal_follow_ups f ON f.membership_id=s.id AND f.branch_id=s.branch_id AND f.status='open'
        WHERE s.branch_id=$1 AND m.status NOT IN ('anonymized','inactive') AND s.status IN ('active','expired') AND s.cancel_effective_date IS NULL
          AND s.end_date BETWEEN $2::date AND $3::date AND NOT EXISTS (SELECT 1 FROM forge.memberships next WHERE next.previous_membership_id=s.id)
          AND ($4::text IS NULL OR m.search_text ILIKE $4)
          AND ($5::date IS NULL OR (s.end_date, s.id) > ($5::date, $6::text))
        ORDER BY s.end_date,s.id LIMIT $7
        """;

    private const string InsertSql = """
        INSERT INTO forge.renewal_follow_ups (id,branch_id,membership_id,status,outcome,note,follow_up_on,closed_at,created_by,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7::date,$8::timestamptz,$9,$10)
        """;

    private const string LockFollowUpSql = """
        SELECT id,membership_id AS "membershipId",status,closed_at AS "closedAt" FROM forge.renewal_follow_ups
        WHERE id=$1 AND membership_id=$2 AND branch_id=$3 FOR UPDATE
        """;

    public async Task<List<RenewalItem>> ListAsync(
        string branchId, string fromDay, string toDay, string? pattern, RenewalCursor? after, int take, CancellationToken cancellationToken) =>
        [
            .. await sql.QueryAsync(
                    ListSql,
                    [branchId, fromDay, toDay, pattern, after?.EndDate, after?.Id, take],
                    row =>
                    {
                        JsonElement? followUp = null;
                        if (!row.IsDBNull(7))
                        {
                            using var document = JsonDocument.Parse(row.GetString(7));
                            followUp = document.RootElement.Clone();
                        }

                        return new RenewalItem(
                            row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3),
                            LocalDatePattern.Iso.Format(row.GetFieldValue<LocalDate>(4)), LocalDatePattern.Iso.Format(row.GetFieldValue<LocalDate>(5)),
                            row.GetString(6), followUp);
                    },
                    cancellationToken)
                .ConfigureAwait(false),
        ];

    public async Task<bool> LockMembershipAsync(string membershipId, string branchId, CancellationToken cancellationToken) =>
        await sql.QuerySingleAsync(
                "SELECT id FROM forge.memberships WHERE id=$1 AND branch_id=$2 FOR UPDATE",
                [membershipId, branchId],
                row => row.GetString(0),
                cancellationToken)
            .ConfigureAwait(false) is not null;

    public Task CloseOpenAsync(string branchId, string membershipId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.renewal_follow_ups SET status='closed',closed_at=now() WHERE branch_id=$1 AND membership_id=$2 AND status='open'",
            [branchId, membershipId],
            cancellationToken);

    public Task InsertAsync(NewFollowUp followUp, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(followUp);
        var f = followUp.FollowUp;
        return sql.ExecuteAsync(
            InsertSql,
            [f.Id, followUp.BranchId, f.MembershipId, f.Status, f.Outcome, f.Note, followUp.FollowUpOn, followUp.ClosedAt, followUp.CreatedBy, followUp.CreatedAt],
            cancellationToken);
    }

    public Task<FollowUpClosed?> LockFollowUpAsync(string followUpId, string membershipId, string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            LockFollowUpSql,
            [followUpId, membershipId, branchId],
            row => new FollowUpClosed(
                row.GetString(0), row.GetString(1), row.GetString(2), row.IsDBNull(3) ? null : JsTimestamp.Format(row.GetFieldValue<Instant>(3))),
            cancellationToken);

    public Task CloseAsync(string followUpId, Instant closedAt, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.renewal_follow_ups SET status='closed',closed_at=$2 WHERE id=$1", [followUpId, closedAt], cancellationToken);
}
