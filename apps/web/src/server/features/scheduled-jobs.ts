import "server-only";
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { makeContext, type Context } from "../api/context";
import { logFailure } from "../api/log";
import { Problem } from "../domain/problem";
import { gymDay } from "../domain/dates";
import { currentCapacity } from "../platform/capacity";
import { limitTo, branchScope } from "../platform/data-scope";
import { redactUpstreamMessage } from "../platform/outbound-security";
import { withDatabase, type Database } from "../platform/postgres";
import type { Session } from "../domain/access";
import { systemActor, systemUserPrefix } from "../services/audit";
import { finishIdentityErasures } from "../services/auth-erasure";
import { troubledJobs } from "../services/job-health";
import { catchUpDoors, doorWorkDue } from "../services/door-access";
import { fetchPunches } from "./biometric-punches";
import { branch } from "../services/branches";
import { sendDueMessages } from "./integrations";
import { endExpiredRoles } from "./organization";
import { checkOpenPayments, onlinePaymentsReady, PAYMENTS_DUE } from "./online-payments";
import { checkPendingRefunds, refundRequestsReady, REFUNDS_DUE } from "./refunds";
import { renewDueMemberships } from "./renewals";
import { endingSoonSql, renewalWindowSql } from "../services/renewal-rules";

/** Messages queued longer ago wait for a person: switching a gateway on must not send weeks of old reminders. */
export const AUTOMATIC_MESSAGE_AGE_HOURS = 24;
/** No branch is started after this, so a run ends before the next one (every five minutes). */
const RUN_BUDGET_MS = 240_000;
/**
 * Branches worked on at the same time, so one with a slow gateway does not hold up the rest. Each has one database
 * connection and at most one call to an outside service open; Cloudflare allows a request six connections in all.
 */
const BRANCHES_AT_ONCE = 3;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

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
  /** Messages about an account do not wait for the branch's sending hours. */
  noticesDue: boolean;
  doorOn: boolean;
  doorWork: boolean;
  refundsDue: boolean;
  paymentsDue: boolean;
}

/**
 * The five-minute job (worker/scheduled.ts): sends due messages and fetches door punches for every branch that has
 * them switched on, finishes door changes and removals a save could not, asks Razorpay about payment links still open and
 * refunds still on their way, and once an hour renews the memberships set to renew by themselves (an invoice, never a charge) and retries the
 * sign-in identities of erased members. Also once an hour it reports daily jobs that are late or failing: those run in the
 * database, so nothing else would notice that their schedule stopped. A closed branch takes no check-ins (api/closed-branch.ts), so its punches are
 * skipped; its door still follows the records, and money it owes still goes back. One read finds the work, so a run with
 * nothing to do costs one query. Branches are isolated: a failure is logged and shown on that connection, and the others
 * still run, BRANCHES_AT_ONCE at a time.
 */
export async function runScheduledJobs(request: NextRequest, now = new Date()) {
  const deadline = Date.now() + RUN_BUDGET_MS;
  // Every quarter of an hour each door is compared with the records; in between, only marked work counts.
  const compareDoors = now.getUTCMinutes() % 15 < 5;
  const onTheHour = now.getUTCMinutes() < 5;
  const { due, renewals, paused } = await withDatabase(async (db) => {
    await limitTo(db, { purpose: "system" });
    const found = {
      due: await branchesWithWorkDue(db, compareDoors),
      renewals: onTheHour ? await branchesWithRenewalsDue(db) : [],
    };
    // The same pause as every other write (api/dispatch.ts): nothing is lost, the next run after it picks the work up.
    const some = found.due.length + found.renewals.length > 0;
    return { ...found, paused: some && (await currentCapacity(db)).level === "locked" };
  });
  const totals = {
    branches: due.length,
    sent: 0,
    admitted: 0,
    renewed: 0,
    payments: 0,
    refunds: 0,
    doors: 0,
    erased: 0,
    expiredRoles: 0,
    lateJobs: 0,
    failures: 0,
    postponed: 0,
  };
  /** Adds only once the answer is there: `totals.x += await …` would forget what another branch added meanwhile. */
  const count = async (total: keyof typeof totals, work: Promise<number>) => {
    const done = await work;
    totals[total] += done;
  };
  const attempt = async ({ traceId }: Pick<Context, "traceId">, route: string, job: () => Promise<void>) => {
    try {
      await job();
    } catch (error) {
      totals.failures += 1;
      const problem = error instanceof Problem ? error : null;
      logFailure(
        "Forge scheduled job failed",
        {
          traceId,
          method: "JOB",
          route,
          code: problem?.code ?? "internal-error",
          status: problem?.status ?? 500,
        },
        error,
      );
    }
  };
  // Not held back by a pause: access that has ended must end.
  await attempt({ traceId: randomUUID() }, "expired-roles", () =>
    withDatabase(async (db) => {
      await limitTo(db, { purpose: "system" });
      await count("expiredRoles", endExpiredRoles(makeContext(request, db, {})));
    }),
  );
  if (onTheHour) await attempt({ traceId: randomUUID() }, "job-health", () => count("lateJobs", reportTroubledJobs()));
  if (paused) return { ...totals, postponed: due.length + renewals.length };

  /** A few items at a time, each with its own database access: transactions of two branches never share a connection. */
  const inTurns = async <T>(
    items: readonly T[],
    branchOf: (item: T) => string,
    work: (context: Context, item: T) => Promise<void>,
  ) => {
    let next = 0;
    const lane = async () => {
      while (next < items.length) {
        const item = items[next++]!;
        if (Date.now() > deadline) {
          totals.postponed += 1;
          continue;
        }
        // Only the database itself can fail here: every piece of work reports its own failure.
        await attempt({ traceId: randomUUID() }, "database", () =>
          withDatabase(async (db) => {
            await limitTo(db, branchScope(branchOf(item)));
            await work(makeContext(request, db, {}), item);
          }),
        );
      }
    };
    await Promise.all(Array.from({ length: Math.min(BRANCHES_AT_ONCE, items.length) }, lane));
  };

  await inTurns(
    due,
    (b) => b.id,
    async (context, b) => {
      // Money first: a slow message gateway must not hold up somebody's payment or refund.
      if (b.paymentsDue) await attempt(context, "payments", () => count("payments", checkOpenPayments(context, b.id)));
      if (b.refundsDue) await attempt(context, "refunds", () => count("refunds", checkPendingRefunds(context, b.id)));
      if (b.doorWork)
        await attempt(context, "door-access", () =>
          count("doors", catchUpDoors(context, b, { compare: compareDoors })),
        );
      if (b.messagesDue || b.noticesDue)
        await attempt(context, "messages", () => count("sent", sendBranchMessages(context, b.id, !b.messagesDue)));
      if (b.doorOn)
        await attempt(context, "door-punches", () => count("admitted", fetchBranchPunches(context, b, now)));
    },
  );
  await inTurns(
    renewals,
    (id) => id,
    async (anonymous, branchId) => {
      const context = { ...anonymous, session: jobSession("auto-renew", branchId) };
      await attempt(context, "auto-renew", async () => {
        const run = await renewDueMemberships(context, await branch(context));
        totals.renewed += run.renewed.length;
      });
    },
  );
  if (onTheHour && Date.now() <= deadline)
    await attempt({ traceId: randomUUID() }, "identity-erasure", () =>
      withDatabase(async (db) => {
        await limitTo(db, { purpose: "system" });
        await count("erased", finishIdentityErasures(makeContext(request, db, {})));
      }),
    );
  return totals;
}

/** One log line for each daily job that needs somebody to look (runbooks/operations.md); the bell shows the same. */
async function reportTroubledJobs() {
  const troubled = await withDatabase(async (db) => {
    await limitTo(db, { purpose: "system" });
    return troubledJobs(db);
  });
  for (const { branchId, job, state } of troubled)
    logFailure("Forge background job needs attention", {
      traceId: randomUUID(),
      method: "JOB",
      route: `${job}/${branchId}`,
      code: `background-job-${state}`,
      status: 500,
    });
  return troubled.length;
}

/** What each branch has to do now, in one read. The order is random, so a run cut short does not always skip the same. */
async function branchesWithWorkDue(db: Database, compareDoors: boolean) {
  const refundsDue = (await refundRequestsReady(db)) ? REFUNDS_DUE : "false";
  const paymentsDue = (await onlinePaymentsReady({ db })) ? PAYMENTS_DUE : "false";
  const doorWork = compareDoors
    ? "EXISTS (SELECT 1 FROM forge.biometric_connectors c WHERE c.branch_id=b.id AND c.enabled)"
    : await doorWorkDue({ db });
  return db.rows<DueBranch>(
    `SELECT * FROM (
       SELECT b.id, b.time_zone AS "timeZone",
         EXISTS (SELECT 1 FROM forge.provider_connectors p
           JOIN forge.reminder_jobs r ON r.branch_id=p.branch_id
           WHERE p.branch_id=b.id AND p.category='messaging' AND p.enabled AND ${WITHIN_SENDING_HOURS}
             AND r.status IN ('queued','retry_scheduled') AND r.next_attempt_at <= now()
             AND r.created_at > now() - make_interval(hours => $1::int)) AS "messagesDue",
         EXISTS (SELECT 1 FROM forge.provider_connectors p
           JOIN forge.reminder_jobs r ON r.branch_id=p.branch_id AND r.member_id IS NULL
           WHERE p.branch_id=b.id AND p.category='messaging' AND p.enabled
             AND r.status IN ('queued','retry_scheduled') AND r.next_attempt_at <= now()
             AND r.created_at > now() - interval '24 hours') AS "noticesDue",
         EXISTS (SELECT 1 FROM forge.biometric_connectors c WHERE c.branch_id=b.id AND c.enabled)
           AND NOT EXISTS (SELECT 1 FROM forge.settings s WHERE s.branch_id=b.id AND s.key='closure') AS "doorOn",
         ${doorWork} AS "doorWork",
         ${paymentsDue} AS "paymentsDue",
         ${refundsDue} AS "refundsDue"
       FROM forge.branches b) w
     WHERE w."messagesDue" OR w."noticesDue" OR w."doorOn" OR w."doorWork" OR w."paymentsDue" OR w."refundsDue"
     ORDER BY random()`,
    [AUTOMATIC_MESSAGE_AGE_HOURS],
  );
}

/**
 * Open branches with an auto-renew membership inside the renewal window (WF-18). Asked once an hour: a membership that
 * cannot be renewed (its plan is archived, say) stays due, and retrying it every five minutes would help nobody.
 */
async function branchesWithRenewalsDue(db: Database) {
  const rows = await db.rows<{ id: string }>(
    `SELECT b.id FROM forge.branches b
     WHERE NOT EXISTS (SELECT 1 FROM forge.settings c WHERE c.branch_id=b.id AND c.key='closure')
       AND EXISTS (SELECT 1 FROM forge.memberships s WHERE s.branch_id=b.id AND (to_jsonb(s)->>'auto_renew')::bool
         AND ${endingSoonSql({ plan: "s", today: "(now() AT TIME ZONE b.time_zone)::date", days: renewalWindowSql("b.id") })})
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

async function sendBranchMessages(context: Context, branchId: string, accountsOnly: boolean) {
  try {
    const actor = systemActor(branchId);
    const result = await sendDueMessages(context, branchId, actor, AUTOMATIC_MESSAGE_AGE_HOURS, accountsOnly);
    return result?.sent ?? 0;
  } catch (error) {
    // The gateway itself was unusable (refused address, unreadable secret); a refused message is recorded on the message.
    const message = error instanceof Problem ? error.message : "Sending messages failed.";
    await context.db.rows(
      "UPDATE forge.provider_connectors SET last_error=$2 WHERE branch_id=$1 AND category='messaging'",
      [branchId, redactUpstreamMessage(message)],
    );
    throw error;
  }
}

/**
 * Whether this run also fetches yesterday, for a punch just before midnight or one the gateway got late. The gateway
 * answers in whole days, so doing it every time would download the same day all day long: once an hour is enough, in a
 * run that renews nothing and compares no doors, and every run in the gym's first hour of the day.
 */
const fetchesYesterday = (timeZone: string, now: Date) =>
  Math.floor(now.getUTCMinutes() / 5) === 1 ||
  gymDay(timeZone, new Date(now.getTime() - HOUR_MS)) !== gymDay(timeZone, now);

/** One request a day fetched, so an answer stays well under the size limit (platform/biometric-idms.ts). */
async function fetchBranchPunches(context: Context, b: DueBranch, now: Date) {
  const today = gymDay(b.timeZone, now);
  const days = fetchesYesterday(b.timeZone, now)
    ? [gymDay(b.timeZone, new Date(now.getTime() - DAY_MS)), today]
    : [today];
  let admitted = 0;
  let failure: unknown;
  for (const gymDate of days) {
    try {
      const result = await fetchPunches(
        context,
        b,
        { fromDate: gymDate, toDate: gymDate, maxSkewMinutes: 5 },
        { actor: systemActor(b.id), recordedBy: "system:door-punches", auditEmpty: false },
      );
      admitted += result.admitted;
    } catch (error) {
      failure ??= error;
      // A silent gateway will not answer for today either; anything else must not keep today's check-ins out.
      if (error instanceof Problem && error.code === "biometric-gateway-unreachable") break;
    }
  }
  if (failure === undefined) {
    // Keeps "last verified" current without a write every five minutes.
    await context.db.rows(
      `UPDATE forge.biometric_connectors SET last_tested_at=now(), last_error=NULL
       WHERE branch_id=$1 AND (last_error IS NOT NULL OR last_tested_at IS NULL OR last_tested_at < now() - interval '1 hour')`,
      [b.id],
    );
    return admitted;
  }
  const message = failure instanceof Problem ? failure.message : "Fetching door punches failed.";
  await context.db.rows(
    "UPDATE forge.biometric_connectors SET last_tested_at=now(), last_error=$2 WHERE branch_id=$1",
    [b.id, redactUpstreamMessage(message)],
  );
  throw failure;
}
