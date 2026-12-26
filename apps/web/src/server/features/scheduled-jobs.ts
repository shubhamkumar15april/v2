import "server-only";
import type { NextRequest } from "next/server";
import { makeContext, type Context } from "../api/context";
import { logFailure } from "../api/log";
import { Problem } from "../api/problem";
import { gymDay } from "../domain/dates";
import { currentCapacity } from "../platform/capacity";
import { redactUpstreamMessage } from "../platform/outbound-security";
import { withDatabase, type Database } from "../platform/postgres";
import type { Session } from "../domain/access";
import { systemActor, systemUserPrefix } from "../services/audit";
import { fetchPunches } from "./biometrics";
import { branch } from "./branches";
import { sendDueMessages } from "./integrations";
import { checkPendingRefunds, refundRequestsReady, REFUNDS_DUE } from "./refunds";
import { renewDueMemberships } from "./renewals";

/** Messages queued longer ago wait for a person: switching a gateway on must not send weeks of old reminders. */
export const AUTOMATIC_MESSAGE_AGE_HOURS = 24;
/** No branch is started after this, so a run ends before the next one (every five minutes). */
const RUN_BUDGET_MS = 240_000;
const DAY_MS = 86_400_000;

/**
 * The branch's own sending hours (`config.sendFrom`/`sendTo`, checked in integrations.ts), in its time zone. Compared
 * as "HH:MM" text, so a stored value that is not a time cannot fail the query for every branch.
 */
const WITHIN_SENDING_HOURS = `(p.config_json->>'sendFrom' IS NULL OR p.config_json->>'sendTo' IS NULL
               OR CASE WHEN p.config_json->>'sendFrom' < p.config_json->>'sendTo'
                 THEN to_char(now() AT TIME ZONE b.time_zone,'HH24:MI') >= p.config_json->>'sendFrom'
                  AND to_char(now() AT TIME ZONE b.time_zone,'HH24:MI') < p.config_json->>'sendTo'
                 ELSE to_char(now() AT TIME ZONE b.time_zone,'HH24:MI') >= p.config_json->>'sendFrom'
                   OR to_char(now() AT TIME ZONE b.time_zone,'HH24:MI') < p.config_json->>'sendTo' END)`;

interface DueBranch {
  id: string;
  timeZone: string;
  messagesDue: boolean;
  doorOn: boolean;
  refundsDue: boolean;
}

/**
 * The five-minute job (worker/scheduled.ts): sends due messages and fetches door punches for every branch that has
 * them switched on, asks Razorpay about refunds still on their way, and once an hour renews the memberships set to renew
 * by themselves (an invoice, never a charge). A closed branch takes no check-ins (api/closed-branch.ts), so its door is
 * skipped; money it owes still goes back. One read finds the work, so a run with nothing to do costs one query. Branches are isolated: a failure is logged and shown on that
 * connection, and the others still run.
 */
export async function runScheduledJobs(request: NextRequest, now = new Date()) {
  const deadline = Date.now() + RUN_BUDGET_MS;
  return withDatabase(async (db) => {
    const refundsDue = (await refundRequestsReady(db)) ? REFUNDS_DUE : "false";
    const due = await db.rows<DueBranch>(
      `SELECT * FROM (
         SELECT b.id, b.time_zone AS "timeZone",
           EXISTS (SELECT 1 FROM forge.provider_connectors p
             JOIN forge.reminder_jobs r ON r.branch_id=p.branch_id
             WHERE p.branch_id=b.id AND p.category='messaging' AND p.enabled AND ${WITHIN_SENDING_HOURS}
               AND r.status IN ('queued','retry_scheduled') AND r.next_attempt_at <= now()
               AND r.created_at > now() - make_interval(hours => $1::int)) AS "messagesDue",
           EXISTS (SELECT 1 FROM forge.biometric_connectors c WHERE c.branch_id=b.id AND c.enabled)
             AND NOT EXISTS (SELECT 1 FROM forge.settings s WHERE s.branch_id=b.id AND s.key='closure') AS "doorOn",
           ${refundsDue} AS "refundsDue"
         FROM forge.branches b) w
       WHERE w."messagesDue" OR w."doorOn" OR w."refundsDue"
       ORDER BY random()`,
      [AUTOMATIC_MESSAGE_AGE_HOURS],
    );
    const renewals = now.getUTCMinutes() < 5 ? await branchesWithRenewalsDue(db) : [];
    const totals = { branches: due.length, sent: 0, admitted: 0, renewed: 0, refunds: 0, failures: 0, postponed: 0 };
    // The same pause as every other write (api/dispatch.ts): nothing is lost, the next run after it picks the work up.
    const work = due.length + renewals.length;
    if (work > 0 && (await currentCapacity(db)).level === "locked") return { ...totals, postponed: work };
    const attempt = async (context: Context, route: string, job: () => Promise<void>) => {
      try {
        await job();
      } catch (error) {
        totals.failures += 1;
        const problem = error instanceof Problem ? error : null;
        logFailure(
          "Forge scheduled job failed",
          {
            traceId: context.traceId,
            method: "JOB",
            route,
            code: problem?.code ?? "internal-error",
            status: problem?.status ?? 500,
          },
          error,
        );
      }
    };
    for (const b of due) {
      if (Date.now() > deadline) {
        totals.postponed += 1;
        continue;
      }
      const context = makeContext(request, db, {});
      // Money first: a slow message gateway must not hold up somebody's refund.
      if (b.refundsDue)
        await attempt(context, "refunds", async () => {
          totals.refunds += await checkPendingRefunds(context, b.id);
        });
      if (b.messagesDue)
        await attempt(context, "messages", async () => {
          totals.sent += await sendBranchMessages(context, db, b.id);
        });
      if (b.doorOn)
        await attempt(context, "door-punches", async () => {
          totals.admitted += await fetchBranchPunches(context, db, b);
        });
    }
    for (const branchId of renewals) {
      if (Date.now() > deadline) {
        totals.postponed += 1;
        continue;
      }
      const context = { ...makeContext(request, db, {}), session: jobSession("auto-renew", branchId) };
      await attempt(context, "auto-renew", async () => {
        totals.renewed += (await renewDueMemberships(context, await branch(context))).renewed.length;
      });
    }
    return totals;
  });
}

/**
 * Open branches with an auto-renew membership inside the renewal window (WF-18). Asked once an hour: a membership that
 * cannot be renewed (its plan is archived, say) stays due, and retrying it every five minutes would help nobody.
 */
async function branchesWithRenewalsDue(db: Database) {
  const rows = await db.rows<{ id: string }>(
    `SELECT b.id FROM forge.branches b
     WHERE NOT EXISTS (SELECT 1 FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure')
       AND EXISTS (SELECT 1 FROM forge.memberships s WHERE s.branch_id=b.id AND s.status='active'
         AND (to_jsonb(s)->>'auto_renew')::bool AND s.cancel_effective_date IS NULL
         AND s.end_date BETWEEN (now() AT TIME ZONE b.time_zone)::date AND (now() AT TIME ZONE b.time_zone)::date
           + coalesce((SELECT (value->>'renewalWindowDays')::int FROM forge.settings WHERE branch_id=b.id AND key='policies'),14)
         AND NOT EXISTS (SELECT 1 FROM forge.memberships r WHERE r.branch_id=s.branch_id AND r.previous_membership_id=s.id))
     ORDER BY random()`,
  );
  return rows.map((row) => row.id);
}

/** Lets a job use the ordinary features, which are scoped to the session's branch. Its rows name the job as the author. */
const jobSession = (job: string, branchId: string): Session => ({
  id: "",
  userId: `${systemUserPrefix}${job}`,
  role: "manager",
  branchId,
  branchName: "",
  branchCurrency: "",
  branchTimeZone: "",
  branchClosed: false,
  displayName: "",
  email: "",
  expiresAt: new Date(0),
  mustChangePassword: false,
  memberId: null,
  trainerId: null,
  authUserId: "",
  authSessionId: "",
});

async function sendBranchMessages(context: Context, db: Database, branchId: string) {
  try {
    const result = await sendDueMessages(context, branchId, systemActor(branchId), AUTOMATIC_MESSAGE_AGE_HOURS);
    return result?.sent ?? 0;
  } catch (error) {
    // The gateway itself was unusable (refused address, unreadable secret); a refused message is recorded on the message.
    const message = error instanceof Problem ? error.message : "Sending messages failed.";
    await db.rows("UPDATE forge.provider_connectors SET last_error=$2 WHERE branch_id=$1 AND category='messaging'", [
      branchId,
      redactUpstreamMessage(message),
    ]);
    throw error;
  }
}

/** Yesterday and today, so a punch just before midnight or during a short gateway outage is not lost. */
async function fetchBranchPunches(context: Context, db: Database, b: DueBranch) {
  const now = new Date();
  try {
    const result = await fetchPunches(
      context,
      b,
      {
        fromDate: gymDay(b.timeZone, new Date(now.getTime() - DAY_MS)),
        toDate: gymDay(b.timeZone, now),
        maxSkewMinutes: 5,
      },
      { actor: systemActor(b.id), recordedBy: "system:door-punches", auditEmpty: false },
    );
    // Keeps "last verified" current without a write every five minutes.
    await db.rows(
      `UPDATE forge.biometric_connectors SET last_tested_at=now(), last_error=NULL
       WHERE branch_id=$1 AND (last_error IS NOT NULL OR last_tested_at IS NULL OR last_tested_at < now() - interval '1 hour')`,
      [b.id],
    );
    return result.admitted;
  } catch (error) {
    const message = error instanceof Problem ? error.message : "Fetching door punches failed.";
    await db.rows("UPDATE forge.biometric_connectors SET last_tested_at=now(), last_error=$2 WHERE branch_id=$1", [
      b.id,
      redactUpstreamMessage(message),
    ]);
    throw error;
  }
}
