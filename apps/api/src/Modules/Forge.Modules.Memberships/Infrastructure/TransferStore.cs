using Forge.Application.Abstractions;
using Forge.Modules.Memberships.Application.Transfers;
using Forge.SharedKernel.Common;
using NodaTime;

namespace Forge.Modules.Memberships.Infrastructure;

/// <summary>member-transfer.ts SQL.</summary>
internal sealed class TransferStore(ISqlExecutor sql) : ITransferStore
{
    public Task<TransferTarget?> TargetAsync(string branchId, CancellationToken cancellationToken) =>
        sql.QuerySingleAsync(
            """
            SELECT b.id,b.name,b.time_zone,b.currency,
              EXISTS(SELECT 1 FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure')
            FROM forge.branches b WHERE b.id=$1
            """,
            [branchId],
            row => (TransferTarget?)new TransferTarget(row.GetString(0), row.GetString(1), row.GetString(2), row.GetString(3), row.GetBoolean(4)),
            cancellationToken);

    public async Task<OpenBusiness> OpenBusinessAsync(string branchId, string memberId, CancellationToken cancellationToken) =>
        (await sql.QuerySingleAsync(
            """
            SELECT ((SELECT coalesce(sum(total_minor),0) FROM forge.invoices WHERE branch_id=$1 AND member_id=$2 AND status<>'void')
                -(SELECT coalesce(sum(a.amount_minor),0) FROM forge.payment_allocations a JOIN forge.invoices i ON i.id=a.invoice_id
                  WHERE i.branch_id=$1 AND i.member_id=$2 AND i.status<>'void'))::bigint,
              ((SELECT coalesce(sum(amount_minor),0) FROM forge.payments WHERE branch_id=$1 AND member_id=$2)
                -(SELECT coalesce(sum(a.amount_minor),0) FROM forge.payment_allocations a JOIN forge.payments p ON p.id=a.payment_id
                  WHERE p.branch_id=$1 AND p.member_id=$2)
                -(SELECT coalesce(sum(r.amount_minor),0) FROM forge.refunds r JOIN forge.payments p ON p.id=r.payment_id
                  WHERE p.branch_id=$1 AND p.member_id=$2))::bigint,
              EXISTS (SELECT 1 FROM forge.deletion_requests WHERE branch_id=$1 AND member_id=$2 AND status='pending'),
              EXISTS (SELECT 1 FROM forge.member_suspensions WHERE branch_id=$1 AND member_id=$2 AND lifted_at IS NULL)
            """,
            [branchId, memberId],
            row => new OpenBusiness(row.GetInt64(0), row.GetInt64(1), row.GetBoolean(2), row.GetBoolean(3)),
            cancellationToken).ConfigureAwait(false))!;

    public Task<IReadOnlyList<LiveMembership>> LiveMembershipsAsync(
        string branchId, string memberId, string targetBranchId, CancellationToken cancellationToken) =>
        sql.QueryAsync(
            """
            SELECT s.id,s.start_date::text,s.end_date::text,s.cancel_effective_date::text,p.name,t.id,
              (s.status='frozen' OR EXISTS (SELECT 1 FROM forge.freezes f WHERE f.branch_id=s.branch_id AND f.membership_id=s.id
                AND f.status IN ('scheduled','active')))
            FROM forge.memberships s JOIN forge.plan_versions v ON v.id=s.plan_version_id JOIN forge.plans p ON p.id=v.plan_id
            LEFT JOIN LATERAL (SELECT tv.id FROM forge.plans tp JOIN forge.plan_versions tv ON tv.plan_id=tp.id
              WHERE tp.branch_id=$3 AND tp.active AND lower(tp.name)=lower(p.name) ORDER BY tv.version_no DESC LIMIT 1) t ON true
            WHERE s.branch_id=$1 AND s.member_id=$2 AND s.status IN ('active','scheduled','frozen')
            ORDER BY s.start_date,s.id FOR UPDATE OF s
            """,
            [branchId, memberId, targetBranchId],
            row => new LiveMembership(
                row.GetString(0), GymCalendar.ParseDate(row.GetString(1)), GymCalendar.ParseDate(row.GetString(2)),
                row.IsDBNull(3) ? null : GymCalendar.ParseDate(row.GetString(3)), row.GetString(4), row.IsDBNull(5) ? null : row.GetString(5),
                row.GetBoolean(6)),
            cancellationToken);
}
