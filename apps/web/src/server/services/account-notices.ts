import type { Context } from "../api/context";
import { id } from "../platform/crypto";
import { columnReady } from "./table-ready";

/** What the holder of an account is told about, because somebody else may have done it. */
export const toldAbout: ReadonlySet<string> = new Set([
  "user.password_changed",
  "user.password_recovered",
  "user.password_reset",
  "user.email_changed",
  "auth.mfa_enabled",
  "auth.mfa_disabled",
  "auth.mfa_reset",
  "auth.mfa_recovery_codes_replaced",
  "role.assigned",
  "role.revoked",
  "role.expired",
  "role.permissions_changed",
]);

const lockedNow = (action: string, metadata: Record<string, unknown>) =>
  (action === "auth.sign_in_failed" || action === "auth.step_up_failed") && metadata.locked === true;

/**
 * Queues an email to the holder of the account that an audit row is about, in the same transaction. The branch's
 * messaging gateway sends it with the next five-minute run, at any hour; a branch without one sends nothing, and My
 * Account shows the same events. One request tells a person one thing.
 */
export async function tellAccountHolder(
  context: Pick<Context, "db" | "traceId">,
  action: string,
  userId: string,
  metadata: Record<string, unknown>,
  branchId: string,
): Promise<void> {
  const locked = lockedNow(action, metadata);
  if (!locked && !toldAbout.has(action)) return;
  if (!(await columnReady(context, "forge.reminder_jobs", "user_id"))) return;
  await context.db.rows(
    `INSERT INTO forge.reminder_jobs
       (id,branch_id,user_id,channel,template_key,recipient,payload_json,status,idempotency_key,created_by,created_at)
     SELECT $1,$2,u.id,'email','account_notice',u.email,
       jsonb_build_object('event',$4::text,'displayName',u.display_name,'occurredAt',now()),'queued',$5,'system:account-notice',now()
     FROM forge.users u WHERE u.id=$3 AND u.email IS NOT NULL
     ON CONFLICT DO NOTHING`,
    [id("rem"), branchId, userId, locked ? "auth.locked" : action, `account:${context.traceId}:${userId}`],
  );
}
