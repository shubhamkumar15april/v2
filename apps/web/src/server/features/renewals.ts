// Retention and collections workflows (docs/audit/WORKFLOWS.md, round 8): WF-18 auto-renew run, WF-19 overdue
// invoice reminders, WF-47 inactive member detection. Forge has no scheduler outside pg_cron and adds no
// database functions (ADR 0004), so the runs are manual management actions; each is safe to repeat.
import { branch } from "./branches";
import { desk, management } from "../domain/access";
import { choice, integer, json, queryKeys } from "../api/input";
import { audit } from "../services/audit";
import { identify, type Context, type Route } from "../api/context";
import { Problem } from "../api/problem";
import { addDays, gymDay } from "../domain/dates";
import { createMembership, reconcileMember } from "./memberships";
import { syncMemberBiometricsBestEffort } from "./biometrics";

const renewalWindow = `coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings
  WHERE branch_id=$1 AND key='policies'),14)`;

/**
 * Renews every auto-renew membership whose end date falls inside the renewal window, onto the latest version of
 * the same plan, starting the day after it ends. Creates the renewal and its open invoice only: Forge stores no
 * cards, so nothing is charged. A membership already renewed (previous_membership_id) is never renewed twice.
 */
async function autoRenewRun(context: Context) {
  queryKeys(context, []);
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const candidates = await context.db.rows<{
    id: string;
    member_id: string;
    end_date: string;
    version_id: string | null;
  }>(
    `SELECT s.id,s.member_id,s.end_date::text AS end_date,
       (SELECT v2.id FROM forge.plan_versions v2 JOIN forge.plans p ON p.id=v2.plan_id
         WHERE v2.plan_id=v.plan_id AND p.active ORDER BY v2.version_no DESC LIMIT 1) AS version_id
     FROM forge.memberships s
     JOIN forge.plan_versions v ON v.id=s.plan_version_id
     JOIN forge.members m ON m.id=s.member_id AND m.branch_id=s.branch_id
     WHERE s.branch_id=$1 AND s.auto_renew AND s.status='active' AND s.cancel_effective_date IS NULL
       AND m.status<>'anonymized'
       AND s.end_date BETWEEN $2::date AND $2::date + ${renewalWindow}
       AND NOT EXISTS (SELECT 1 FROM forge.memberships r WHERE r.branch_id=s.branch_id AND r.previous_membership_id=s.id)
       AND NOT EXISTS (SELECT 1 FROM forge.member_suspensions sp
         WHERE sp.branch_id=s.branch_id AND sp.member_id=s.member_id AND sp.lifted_at IS NULL)
     ORDER BY s.end_date,s.id LIMIT 100`,
    [b.id, today],
  );
  const renewed: { membershipId: string; newMembershipId: string; invoiceNumber: string }[] = [];
  const skipped: { membershipId: string; reason: string }[] = [];
  // One transaction per membership (capped at 100 a run) so one refusal does not undo the others.
  for (const candidate of candidates) {
    if (!candidate.version_id) {
      skipped.push({ membershipId: candidate.id, reason: "The plan is archived." });
      continue;
    }
    try {
      const result = await context.db.transaction(async () => {
        await reconcileMember(context, b, candidate.member_id, today);
        const locked = await context.db.one<{ status: string; cancel_effective_date: string | null }>(
          "SELECT status,cancel_effective_date FROM forge.memberships WHERE id=$1 AND branch_id=$2 FOR UPDATE",
          [candidate.id, b.id],
        );
        if (locked?.status !== "active" || locked.cancel_effective_date)
          throw new Problem(409, "renewal-not-allowed", "Membership is no longer active.");
        const created = await createMembership(
          context,
          b,
          candidate.member_id,
          candidate.version_id!,
          addDays(candidate.end_date, 1),
          today,
          candidate.id,
        );
        await audit(context, "membership.auto_renewed", "membership", candidate.id, {
          newMembershipId: created.membership.id,
        });
        return created;
      });
      renewed.push({
        membershipId: candidate.id,
        newMembershipId: result.membership.id,
        invoiceNumber: result.invoice.number,
      });
      await syncMemberBiometricsBestEffort(context, candidate.member_id);
    } catch (error) {
      if (!(error instanceof Problem)) throw error;
      skipped.push({ membershipId: candidate.id, reason: error.message });
    }
  }
  return { gymDay: today, renewed, skipped };
}

/**
 * Queues an `invoice_overdue` reminder for every unpaid invoice past its due date whose member opted in to the
 * channel. At most one reminder per invoice, channel and day (reminder_jobs idempotency key).
 */
async function overdueReminders(context: Context) {
  // $2 (the gym day) and $3 (the channel) each appear as text and as a typed column: the explicit ::text casts
  // keep PostgreSQL from deducing two types for one parameter (42P08).
  const input = await json(context);
  const channel = choice(input.channel, "channel", ["sms", "whatsapp", "email"]);
  const a = identify(context);
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const optIn = `${channel}_opt_in`;
  const recipient = channel === "email" ? "m.email" : "m.phone";
  return context.db.transaction(async () => {
    const queued = await context.db.rows<{ id: string }>(
      `INSERT INTO forge.reminder_jobs
         (id,branch_id,member_id,channel,template_key,recipient,payload_json,status,last_error,idempotency_key,created_by,created_at)
       SELECT 'rem_'||replace(gen_random_uuid()::text,'-',''),i.branch_id,i.member_id,$3::text,'invoice_overdue',${recipient},
         jsonb_build_object('invoiceId',i.id,'invoiceNumber',i.number,'dueDate',i.due_date,
           'outstandingMinor',i.total_minor-alloc.net,'currency',i.currency),
         'queued',NULL,'invoice-overdue:'||i.id||':'||$3::text||':'||$2::text,$4,now()
       FROM forge.invoices i
       JOIN forge.members m ON m.id=i.member_id AND m.branch_id=i.branch_id
       JOIN forge.messaging_consents mc ON mc.branch_id=i.branch_id AND mc.member_id=i.member_id AND mc.${optIn}
       CROSS JOIN LATERAL (SELECT coalesce(sum(amount_minor),0) AS net FROM forge.payment_allocations
         WHERE invoice_id=i.id) alloc
       WHERE i.branch_id=$1 AND i.status<>'void' AND i.due_date<$2::text::date AND i.total_minor>alloc.net
         AND m.status<>'anonymized' AND coalesce(${recipient},'')<>''
       ON CONFLICT (branch_id,idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING
       RETURNING id`,
      [b.id, today, channel, a.userId],
    );
    await audit(context, "reminder.overdue_run", "branch", b.id, { channel, queued: queued.length });
    return { gymDay: today, channel, queued: queued.length };
  });
}

/** WF-47: members with a current membership and no check-in for `days` days (default 14). */
async function inactiveMembers(context: Context) {
  queryKeys(context, ["days"]);
  const b = await branch(context);
  const today = gymDay(b.timeZone);
  const raw = context.query.get("days");
  const days = raw == null ? 14 : integer(Number(raw), "days", 1, 365);
  const items = await context.db.rows(
    `SELECT m.id AS "memberId",m.member_code AS "memberCode",trim(m.first_name||' '||m.last_name) AS "memberName",
       m.phone,s.end_date AS "membershipEndDate",last.at AS "lastCheckInAt"
     FROM forge.members m
     JOIN LATERAL (SELECT end_date FROM forge.memberships WHERE branch_id=m.branch_id AND member_id=m.id
       AND status IN ('active','frozen') ORDER BY end_date DESC LIMIT 1) s ON true
     LEFT JOIN LATERAL (SELECT max(checked_in_at) AS at FROM forge.attendance
       WHERE branch_id=m.branch_id AND member_id=m.id) last ON true
     WHERE m.branch_id=$1 AND m.status<>'anonymized'
       AND (last.at IS NULL OR last.at < (($2::date-$3::int)::timestamp AT TIME ZONE $4))
     ORDER BY last.at NULLS FIRST,m.id LIMIT 500`,
    [b.id, today, days, b.timeZone],
  );
  return { gymDay: today, days, items };
}

export const renewalRoutes: Route[] = [
  { method: "POST", path: "/renewals/auto-run", access: management, handler: autoRenewRun },
  { method: "POST", path: "/billing/overdue-reminders", access: management, handler: overdueReminders },
  { method: "GET", path: "/members/inactive", access: desk, handler: inactiveMembers },
];
