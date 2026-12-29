// What is still to be paid: the one place that says so, as SQL. The dashboard, alerts, reports, invoices, check-in, the
// member's page and portal, online payments and the overdue reminders all use it, so they show the same amounts.
// In .NET: Forge.Application.Rules.BalanceRules. tests/database/business-rules.test.ts compares the screens.

/** What payments have put toward an invoice, refunds and reallocations taken off. `invoice` is an alias of forge.invoices. */
export const allocatedSql = (invoice = "i") =>
  `coalesce((SELECT sum(al.amount_minor) FROM forge.payment_allocations al WHERE al.invoice_id=${invoice}.id),0)`;

/** What is left to pay of an invoice that is not void. */
export const outstandingSql = (invoice = "i") => `(${invoice}.total_minor-${allocatedSql(invoice)})`;

/** The invoice still has money to come: neither paid nor void. `allocated` is the SQL of what was put toward it. */
export const unpaidSql = (allocated = allocatedSql(), invoice = "i") =>
  `${invoice}.status IN ('open','partially_paid') AND ${invoice}.total_minor>${allocated}`;

/** Unpaid and past its due date; the due date itself is still in time. */
export const overdueSql = (today: string, allocated = allocatedSql(), invoice = "i") =>
  `${unpaidSql(allocated, invoice)} AND ${invoice}.due_date<${today}`;

/** Everything one member still has to pay. `branch` and `member` are SQL. */
export const memberOutstandingSql = (branch: string, member: string) =>
  `coalesce((SELECT sum(${outstandingSql("ow")}) FROM forge.invoices ow
    WHERE ow.branch_id=${branch} AND ow.member_id=${member} AND ow.status IN ('open','partially_paid')),0)`;

/** What a member paid that no invoice has used and nobody has refunded. */
export const memberCreditSql = (branch: string, member: string) =>
  `((SELECT coalesce(sum(cp.amount_minor),0) FROM forge.payments cp WHERE cp.branch_id=${branch} AND cp.member_id=${member})
    -(SELECT coalesce(sum(al.amount_minor),0) FROM forge.payment_allocations al JOIN forge.payments cp ON cp.id=al.payment_id
      WHERE cp.branch_id=${branch} AND cp.member_id=${member})
    -(SELECT coalesce(sum(rf.amount_minor),0) FROM forge.refunds rf JOIN forge.payments cp ON cp.id=rf.payment_id
      WHERE cp.branch_id=${branch} AND cp.member_id=${member}))`;
