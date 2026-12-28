using Forge.Application.Abstractions;
using Forge.Modules.Billing.Application.Reminders;

namespace Forge.Modules.Billing.Infrastructure;

/// <summary>SQL from renewals.ts (overdue invoice reminders).</summary>
internal sealed class OverdueReminderStore(ISqlExecutor sql) : IOverdueReminderStore
{
    public Task<int> QueueAsync(string branchId, string gymDay, string channel, string createdBy, CancellationToken cancellationToken)
    {
        // Column names cannot be parameters; they come from this fixed list only.
        var (optIn, recipient) = channel switch
        {
            "sms" => ("mc.sms_opt_in", "m.phone"),
            "whatsapp" => ("mc.whatsapp_opt_in", "m.phone"),
            "email" => ("mc.email_opt_in", "m.email"),
            _ => throw new ArgumentOutOfRangeException(nameof(channel), channel, "Unknown reminder channel."),
        };
        return sql.ExecuteAsync(
            $"""
            INSERT INTO forge.reminder_jobs
              (id,branch_id,member_id,channel,template_key,recipient,payload_json,status,last_error,idempotency_key,created_by,created_at)
            SELECT 'rem_'||replace(gen_random_uuid()::text,'-',''),i.branch_id,i.member_id,$3::text,'invoice_overdue',{recipient},
              jsonb_build_object('invoiceId',i.id,'invoiceNumber',i.number,'dueDate',i.due_date,
                'outstandingMinor',i.total_minor-alloc.net,'currency',i.currency),
              'queued',NULL,'invoice-overdue:'||i.id||':'||$3::text||':'||$2::text,$4,now()
            FROM forge.invoices i
            JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id
            JOIN forge.messaging_consents mc ON mc.branch_id=i.branch_id AND mc.member_id=i.member_id AND {optIn}
            CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations
              WHERE invoice_id=i.id) alloc
            WHERE i.branch_id=$1 AND i.status IN ('open','partially_paid') AND i.due_date<$2::text::date AND i.total_minor>alloc.net
              AND m.status<>'anonymized' AND coalesce({recipient},'')<>''
            ON CONFLICT (branch_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
            """,
            [branchId, gymDay, channel, createdBy],
            cancellationToken);
    }
}
