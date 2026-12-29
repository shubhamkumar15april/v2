using System.Data.Common;
using System.Text.Json;
using Forge.Application.Abstractions;
using Forge.Application.Common;
using Forge.Application.Rules;
using Forge.SharedKernel.Access;
using Forge.SharedKernel.Common;
using Forge.SharedKernel.Identifiers;
using Forge.SharedKernel.Problems;
using NodaTime;

namespace Forge.Infrastructure.Security;

/// <inheritdoc />
internal sealed class Approvals(
    ISqlExecutor sql, ICurrentSession currentSession, PermissionMode mode, IDatabaseSchema schema, IAuditWriter audit, IClock clock) : IApprovals
{
    private static readonly string ListSql = ApprovalRules.ListSql("$1", "$2", "$3", "$4");

    public async Task<bool> ReadyAsync(CancellationToken cancellationToken) =>
        mode.ManagesAssignments && currentSession.Require().Access.OrganizationId is not null
        && await schema.HasColumnAsync("forge.approval_requests", "id", cancellationToken).ConfigureAwait(false);

    public IReadOnlyList<string> KindsToApprove()
    {
        var session = currentSession.Require();
        return [.. ApprovalKinds.All.Where(kind => kind switch
        {
            ApprovalKinds.Refund => session.Can(Permissions.PaymentsRefund),
            ApprovalKinds.Discount => session.Can(Permissions.MembershipsDiscount),
            ApprovalKinds.Void => session.Can(Permissions.InvoicesVoid),
            ApprovalKinds.Expense => session.Can(Permissions.ExpensesManage),
            // Somebody who sees the whole organization: an Organization Head or an Owner of all of it.
            _ => session.Access.Everywhere.Contains(Permissions.OrganizationRead),
        })];
    }

    public async Task<bool> OverLimitAsync(string kind, long amountMinor, string currency, CancellationToken cancellationToken)
    {
        if (amountMinor <= 0 || !await ReadyAsync(cancellationToken).ConfigureAwait(false))
        {
            return false;
        }

        var session = currentSession.Require();
        var organization = session.Access.OrganizationId!;
        var limits = await sql.QueryAsync(
                "SELECT currency,above_minor FROM forge.organization_limits WHERE organization_id=$1::text AND kind=$2::text",
                [organization, kind],
                row => (Currency: row.GetString(0), Above: row.GetInt64(1)),
                cancellationToken)
            .ConfigureAwait(false);
        if (limits.Count == 0)
        {
            return false;
        }

        // Limited, but nobody said how much in this currency.
        var limit = limits.Where(row => row.Currency == currency).Select(row => (long?)row.Above).FirstOrDefault();
        if (limit is not { } above || amountMinor > above)
        {
            return true;
        }

        await LockAsync($"limit:{kind}:{session.UserId}", cancellationToken).ConfigureAwait(false);
        var alone = await sql.QuerySingleAsync(
                """
                SELECT coalesce(sum(amount_minor),0)::bigint FROM forge.limit_uses
                WHERE organization_id=$1::text AND user_id=$2::text AND kind=$3::text AND currency=$4::text AND created_at>now()-interval '24 hours'
                """,
                [organization, session.UserId, kind, currency],
                row => row.GetInt64(0),
                cancellationToken)
            .ConfigureAwait(false);
        if ((Int128)alone + amountMinor > above)
        {
            return true;
        }

        await sql.ExecuteAsync(
                """
                INSERT INTO forge.limit_uses (id,organization_id,branch_id,user_id,kind,currency,amount_minor)
                VALUES ($1::text,$2::text,$3::text,$4::text,$5::text,$6::text,$7::bigint)
                """,
                [ForgeId.New("use"), organization, session.BranchId, session.UserId, kind, currency, amountMinor],
                cancellationToken)
            .ConfigureAwait(false);
        return false;
    }

    public async Task<bool> OwnerNeedsApprovalAsync(string role, CancellationToken cancellationToken) =>
        role is "owner" or "org_head" && await ReadyAsync(cancellationToken).ConfigureAwait(false)
        && await sql.QuerySingleAsync(
                "SELECT approve_new_owners FROM forge.organizations WHERE id=$1::text",
                [currentSession.Require().Access.OrganizationId],
                row => row.GetBoolean(0),
                cancellationToken)
            .ConfigureAwait(false);

    public async Task<Approval> AskAsync(NewApproval asked, CancellationToken cancellationToken)
    {
        var session = currentSession.Require();
        var organization = session.Access.OrganizationId!;
        if (asked.SubjectId is not null)
        {
            await LockAsync($"approval:{asked.Kind}:{asked.SubjectId}", cancellationToken).ConfigureAwait(false);
            var same = await sql.QuerySingleAsync(
                    """
                    SELECT 1 FROM forge.approval_requests
                    WHERE organization_id=$1::text AND kind=$2::text AND subject_id=$3::text AND status='waiting'
                    """,
                    [organization, asked.Kind, asked.SubjectId],
                    _ => 1,
                    cancellationToken)
                .ConfigureAwait(false);
            if (same == 1)
            {
                throw Problem.Conflict("This is already waiting for approval.", "approval-waiting");
            }
        }

        var id = ForgeId.New("apr");
        await sql.ExecuteAsync(
                """
                INSERT INTO forge.approval_requests (id,organization_id,branch_id,kind,subject_id,about,reason,amount_minor,currency,payload,requested_by,created_at)
                VALUES ($1::text,$2::text,$3::text,$4::text,$5::text,$6::text,$7::text,$8::bigint,$9::text,$10::text::jsonb,$11::text,$12::timestamptz)
                """,
                [
                    id, organization, asked.BranchId, asked.Kind, asked.SubjectId, asked.About.Length > 300 ? asked.About[..300] : asked.About, asked.Reason,
                    asked.AmountMinor, asked.Currency, JsonSerializer.Serialize(asked.Payload, JsonSerializerOptions.Web), session.UserId, clock.GetCurrentInstant(),
                ],
                cancellationToken)
            .ConfigureAwait(false);
        var about = new Dictionary<string, object?> { ["kind"] = asked.Kind };
        if (asked.SubjectId is not null)
        {
            about["subjectId"] = asked.SubjectId;
        }

        if (asked.AmountMinor is not null)
        {
            about["amountMinor"] = asked.AmountMinor;
        }

        await audit.WriteAsync("approval.requested", "approval_request", id, about, cancellationToken: cancellationToken).ConfigureAwait(false);
        return (await ReadAsync(id, cancellationToken).ConfigureAwait(false))!;
    }

    public Task<Approval?> ReadAsync(string id, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync($"SELECT * FROM ({ListSql}) found WHERE found.id=$5::text", [.. Reader(), id], Row, cancellationToken);

    public Task<AskedFor?> TakeAsync(string id, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            "SELECT payload::text,requested_by FROM forge.approval_requests WHERE id=$1::text AND status='waiting' AND payload IS NOT NULL FOR UPDATE",
            [id],
            Waiting,
            cancellationToken);

    public Task CloseAsync(string id, bool approved, CancellationToken cancellationToken) =>
        sql.ExecuteAsync(
            "UPDATE forge.approval_requests SET status=$2::text,payload=NULL,decided_by=$3::text,decided_at=now() WHERE id=$1::text",
            [id, approved ? "approved" : "declined", currentSession.Require().UserId],
            cancellationToken);

    public Task<IReadOnlyList<Approval>> ListAsync(bool waiting, ApprovalCursor? after, int take, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            $"""
            SELECT * FROM ({ListSql}) found WHERE (found.status='waiting')=$5::bool
              AND ($6::timestamptz IS NULL OR (found."createdAt",found.id) < ($6::timestamptz,$7::text))
            ORDER BY found."createdAt" DESC,found.id DESC LIMIT $8::int
            """,
            [.. Reader(), waiting, after is null ? null : JsTimestamp.Parse(after.CreatedAt), after?.Id, take],
            Row,
            cancellationToken);

    private object?[] Reader()
    {
        var session = currentSession.Require();
        return [session.Access.OrganizationId ?? string.Empty, session.BranchId, session.UserId, KindsToApprove().ToArray()];
    }

    private Task<int> LockAsync(string key, CancellationToken cancellationToken) =>
        sql.ExecuteAsync("SELECT pg_advisory_xact_lock(hashtextextended($1::text,0))", [key], cancellationToken);

    private static AskedFor Waiting(DbDataReader r)
    {
        using var payload = JsonDocument.Parse(r.GetString(0));
        return new AskedFor(payload.RootElement.Clone(), r.GetString(1));
    }

    private static Approval Row(DbDataReader r) => new(
        r.GetString(0), r.GetString(1), r.GetString(2), r.GetString(3), Text(r, 4), Text(r, 5), r.IsDBNull(6) ? null : r.GetInt64(6), Text(r, 7),
        Text(r, 8), Text(r, 9), Text(r, 10), Text(r, 11), When(r, 12)!, Text(r, 13), r.GetBoolean(14), When(r, 15), Text(r, 16), r.GetBoolean(18));

    private static string? Text(DbDataReader r, int i) => r.IsDBNull(i) ? null : r.GetString(i);

    private static string? When(DbDataReader r, int i) => r.IsDBNull(i) ? null : JsTimestamp.Format(r.GetFieldValue<Instant>(i));
}
