using System.Data.Common;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Modules.Leads.Application.Leads;
using NodaTime;
using NodaTime.Text;

namespace Forge.Modules.Leads.Infrastructure;

/// <summary>SQL from leads.ts (leads, activities, funnel).</summary>
internal sealed class LeadStore(ISqlExecutor sql) : ILeadStore
{
    private const string Fields = """
        id,first_name AS "firstName",last_name AS "lastName",phone,email,source,stage,
          follow_up_on AS "followUpOn",owner_user_id AS "ownerUserId",converted_member_id AS "convertedMemberId",version
        """;

    private static readonly string ListSql = $"""
        SELECT {Fields},created_at AS "createdAt" FROM forge.leads WHERE branch_id=$1 AND ($2::text IS NULL OR stage=$2)
          AND ($3::text IS NULL OR source=$3) AND ($4::text IS NULL OR owner_user_id=$4)
          AND (NOT $5::bool OR follow_up_on<=$6::date AND stage NOT IN ('lost','won'))
          AND ($7::text IS NULL OR (first_name||' '||last_name||' '||phone||' '||coalesce(email,'')) ILIKE $7)
          AND ($8::timestamptz IS NULL OR (created_at, id) < ($8::timestamptz, $9::text))
        ORDER BY created_at DESC,id DESC LIMIT $10
        """;

    private const string ActivitiesSql = """
        SELECT id,type,note,occurred_at AS "occurredAt",actor_user_id AS "actorUserId"
        FROM forge.lead_activities WHERE branch_id=$1 AND lead_id=$2 ORDER BY occurred_at DESC,id
        """;

    private const string MatchingSql = """
        SELECT id,member_code AS "memberCode",first_name||' '||last_name AS "displayName"
        FROM forge.members WHERE branch_id=$1 AND phone=$2 AND status<>'anonymized' ORDER BY id
        """;

    private const string InsertSql = """
        INSERT INTO forge.leads (id,branch_id,first_name,last_name,phone,email,source,follow_up_on,stage,version,owner_user_id,created_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,$11,$12)
        """;

    private const string UpdateSql = """
        UPDATE forge.leads SET first_name=$2,last_name=$3,phone=$4,email=$5,source=$6,follow_up_on=$7::date,version=version+1 WHERE id=$1
        """;

    private const string InsertActivitySql = """
        INSERT INTO forge.lead_activities (id,branch_id,lead_id,type,note,occurred_at,actor_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7)
        """;

    public Task<List<LeadListItem>> ListAsync(LeadFilter filter, LeadCursor? after, int take, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(filter);
        return ToListAsync(sql.QueryAsync(
            ListSql,
            [
                filter.BranchId, filter.Stage, filter.Source, filter.OwnerId, filter.FollowUpDue, filter.Today, filter.Pattern,
                after is null ? null : JsTimestamp.Parse(after.CreatedAt), after?.Id, take,
            ],
            row => new LeadListItem(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), NullableString(row, 4), row.GetString(5), row.GetString(6),
                NullableDate(row, 7), NullableString(row, 8), NullableString(row, 9), row.GetInt32(10), JsTimestamp.Format(row.GetFieldValue<Instant>(11))),
            cancellationToken));
    }

    public async Task<IReadOnlyDictionary<string, int>> FunnelAsync(string branchId, CancellationToken cancellationToken)
    {
        var rows = await sql.QueryAsync(
                "SELECT stage,count(*)::int AS count FROM forge.leads WHERE branch_id=$1 GROUP BY stage",
                [branchId],
                row => (Stage: row.GetString(0), Count: row.GetInt32(1)),
                cancellationToken)
            .ConfigureAwait(false);
        var funnel = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var (stage, count) in rows)
        {
            funnel[stage] = count;
        }

        return funnel;
    }

    public Task<LeadRecord?> GetAsync(string id, string branchId, bool forUpdate, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            $"""
            SELECT {Fields},lost_reason AS "lostReason",trial_at AS "trialAt",to_jsonb(leads)->>'details'
            FROM forge.leads WHERE id=$1 AND branch_id=$2{(forUpdate ? " FOR UPDATE" : string.Empty)}
            """,
            [id, branchId],
            row => new LeadRecord(
                row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), NullableString(row, 4), row.GetString(5), row.GetString(6),
                NullableDate(row, 7), NullableString(row, 8), NullableString(row, 9), row.GetInt32(10), NullableString(row, 11),
                row.IsDBNull(12) ? null : JsTimestamp.Format(row.GetFieldValue<Instant>(12)),
                PersonDetails.FromStored(NullableString(row, 13))),
            cancellationToken);

    public Task<IReadOnlyList<LeadActivityItem>> ActivitiesAsync(string branchId, string leadId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            ActivitiesSql,
            [branchId, leadId],
            row => new LeadActivityItem(
                row.GetString(0), row.GetString(1), row.GetString(2), JsTimestamp.Format(row.GetFieldValue<Instant>(3)), NullableString(row, 4)),
            cancellationToken);

    public Task<IReadOnlyList<MatchingMember>> MatchingMembersAsync(string branchId, string phone, CancellationToken cancellationToken) =>
        sql.QueryAsync(MatchingSql, [branchId, phone], row => new MatchingMember(row.GetString(0), row.GetString(1), row.GetString(2)), cancellationToken);

    public Task InsertAsync(LeadSaved lead, string branchId, string? followUpOn, string ownerUserId, Instant createdAt, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(lead);
        return sql.ExecuteAsync(
            InsertSql,
            [lead.Id, branchId, lead.FirstName, lead.LastName, lead.Phone, lead.Email, lead.Source, followUpOn, lead.Stage, lead.Version, ownerUserId, createdAt],
            cancellationToken);
    }

    public Task UpdateAsync(LeadSaved lead, string? followUpOn, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(lead);
        return sql.ExecuteAsync(UpdateSql, [lead.Id, lead.FirstName, lead.LastName, lead.Phone, lead.Email, lead.Source, followUpOn], cancellationToken);
    }

    public Task ConvertAsync(string id, string memberId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("UPDATE forge.leads SET converted_member_id=$2,stage='won',version=version+1 WHERE id=$1", [id, memberId], cancellationToken);

    public Task MoveAsync(string id, string stage, string? lostReason, Instant? trialAt, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.leads SET stage=$2,lost_reason=$3,trial_at=$4::timestamptz,version=version+1 WHERE id=$1",
            [id, stage, lostReason, trialAt],
            cancellationToken);

    public Task InsertActivityAsync(
        string id, string branchId, string leadId, string type, string note, Instant occurredAt, string actorUserId, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(InsertActivitySql, [id, branchId, leadId, type, note, occurredAt, actorUserId], cancellationToken);

    private static async Task<List<T>> ToListAsync<T>(Task<IReadOnlyList<T>> rows) => [.. await rows.ConfigureAwait(false)];

    private static string? NullableString(DbDataReader row, int ordinal) => row.IsDBNull(ordinal) ? null : row.GetString(ordinal);

    private static string? NullableDate(DbDataReader row, int ordinal) =>
        row.IsDBNull(ordinal) ? null : LocalDatePattern.Iso.Format(row.GetFieldValue<LocalDate>(ordinal));
}
