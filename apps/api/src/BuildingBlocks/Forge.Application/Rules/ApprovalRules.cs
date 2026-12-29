namespace Forge.Application.Rules;

/// <summary>
/// The requests that wait for a second person, as SQL: refunds, which stay with their payment, beside everything else. In
/// the web app: <c>approvalsSql</c> of services/approvals.ts (keep the two alike).
/// </summary>
public static class ApprovalRules
{
    /// <summary>
    /// Every request of a branch, and those of the whole organization, that the reader may decide about or asked for. All
    /// parameters are SQL; <paramref name="kinds"/> are the kinds the reader may approve.
    /// </summary>
    public static string ListSql(string organization, string branch, string reader, string kinds) => $"""
        SELECT a.*,(a.status='waiting' AND NOT a."requestedByMe" AND a.kind=ANY({kinds}::text[])
            AND a.subject IS DISTINCT FROM {reader}::text) AS "canApprove"
        FROM (
          SELECT r.id::text,r.kind::text,r.status::text,r.about::text,
            CASE r.kind WHEN 'owner' THEN coalesce(p.display_name,r.payload->>'displayName')
              ELSE trim(m.first_name||' '||m.last_name) END AS "personName",
            r.reason::text,r.amount_minor AS "amountMinor",r.currency::text,b.name::text AS "branchName",
            m.id::text AS "memberId",i.id::text AS "invoiceId",NULL::text AS "paymentId",r.created_at AS "createdAt",
            asked.display_name::text AS "requestedByName",r.requested_by={reader}::text AS "requestedByMe",r.decided_at AS "decidedAt",
            decided.display_name::text AS "decidedByName",r.subject_id::text AS subject
          FROM forge.approval_requests r
            LEFT JOIN forge.branches b ON b.id=r.branch_id
            LEFT JOIN forge.invoices i ON r.kind='void' AND i.id=r.subject_id
            LEFT JOIN forge.members m ON m.id=CASE r.kind WHEN 'discount' THEN r.subject_id ELSE i.member_id END
            LEFT JOIN forge.users p ON r.kind='owner' AND p.id=r.subject_id
            LEFT JOIN forge.users asked ON asked.id=r.requested_by
            LEFT JOIN forge.users decided ON decided.id=r.decided_by
          WHERE r.organization_id={organization}::text AND (r.branch_id IS NULL OR r.branch_id={branch}::text)
          UNION ALL
          SELECT r.id,'refund',CASE WHEN r.status='awaiting_approval' THEN 'waiting' WHEN r.status='declined' THEN 'declined'
              ELSE 'approved' END,'Refund',trim(m.first_name||' '||m.last_name),r.reason,r.amount_minor,r.currency,b.name,
            m.id,NULL,r.payment_id,r.created_at,asked.display_name,r.created_by={reader}::text,r.decided_at,decided.display_name,NULL
          FROM forge.payment_refund_requests r
            JOIN forge.payments pay ON pay.id=r.payment_id
            JOIN forge.branches b ON b.id=r.branch_id
            LEFT JOIN forge.members m ON m.id=pay.member_id
            LEFT JOIN forge.users asked ON asked.id=r.created_by
            LEFT JOIN forge.users decided ON decided.id=r.decided_by
          WHERE r.branch_id={branch}::text AND (r.status='awaiting_approval' OR r.decided_by IS NOT NULL)
        ) a
        WHERE a."requestedByMe" OR a.kind=ANY({kinds}::text[])
        """;
}
