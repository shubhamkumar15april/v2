import type { Context } from "../api/context";
import { clientAddress } from "../platform/client-address";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";
import { tellAccountHolder } from "./account-notices";

/** Who did it: a session, or the system (a scheduled job), which has no user. */
export interface AuditActor {
  userId: string | null;
  role: string;
  branchId: string | null;
}

/** The scheduled jobs' actor, as AuditActor.System in .NET. */
export const systemActor = (branchId: string): AuditActor => ({ userId: null, role: "anonymous", branchId });

/** Jobs that write through the ordinary features act under a session whose user id starts with this. */
export const systemUserPrefix = "system:";

/** Who a context acts as. A scheduled job has no user, so its audit rows say so; a program is named by its API key. */
function actorOf(session: Context["session"]): AuditActor | null {
  if (session?.userId.startsWith(systemUserPrefix)) return systemActor(session.branchId);
  return session?.apiKey ? { userId: session.userId, role: "api-key", branchId: session.branchId } : session;
}

/**
 * The same person, for something they changed in another branch: that branch's own log has to show it. Without a branch
 * (the whole organization) it is recorded where the person is working.
 */
export function actorAt(context: Context, branchId: string | null): AuditActor | null {
  const actor = actorOf(context.session);
  return actor && branchId ? { userId: actor.userId, role: actor.role, branchId } : actor;
}

/** Somebody at sign-in, when no session says where they work: the account itself, recorded in its first branch. */
export async function accountActor(context: Pick<Context, "db">, userId: string): Promise<AuditActor | null> {
  const row = await context.db.one<{ role: string; branch_id: string }>(
    `SELECT u.role,b.branch_id FROM forge.users u JOIN forge.user_branches b ON b.user_id=u.id
     WHERE u.id=$1 ORDER BY b.branch_id LIMIT 1`,
    [userId],
  );
  return row ? { userId, role: row.role, branchId: row.branch_id } : null;
}

/** Where a request came from. Scheduled work comes from nowhere. */
function addressOf(context: Context): string | null {
  if (context.session?.userId.startsWith(systemUserPrefix)) return null;
  const address = clientAddress(context.request);
  return address === "direct" ? null : address.slice(0, 64);
}

export async function audit(
  context: Context,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Record<string, unknown> = {},
  actor: AuditActor | null = actorOf(context.session),
): Promise<void> {
  await insert(context.db, "audit_events", {
    id: id("aud"),
    occurred_at: new Date(),
    actor_user_id: actor?.userId ?? null,
    actor_role: actor?.role ?? "anonymous",
    action,
    entity_type: entityType,
    entity_id: entityId,
    branch_id: actor?.branchId ?? null,
    request_id: context.traceId,
    ip_address: addressOf(context),
    metadata: JSON.stringify(metadata),
  });
  if (entityType === "user" && actor?.branchId)
    await tellAccountHolder(context, action, entityId, metadata, actor.branchId);
}

/**
 * One audit row per entity, written in a single statement (architecture review AR-05): the same columns as `audit`,
 * for bulk actions that would otherwise insert up to a thousand rows one round trip at a time.
 */
export async function auditMany(
  context: Context,
  action: string,
  entityType: string,
  entries: ReadonlyArray<{ entityId: string; metadata?: Record<string, unknown> }>,
  actor: AuditActor | null = actorOf(context.session),
): Promise<void> {
  if (entries.length === 0) return;
  await context.db.rows(
    `INSERT INTO forge.audit_events
       (id,occurred_at,actor_user_id,actor_role,action,entity_type,entity_id,branch_id,request_id,ip_address,metadata)
     SELECT e.id,$1,$2,$3,$4,$5,e.entity_id,$6,$7,$8,e.metadata::jsonb
     FROM unnest($9::text[],$10::text[],$11::text[]) AS e(id,entity_id,metadata)`,
    [
      new Date(),
      actor?.userId ?? null,
      actor?.role ?? "anonymous",
      action,
      entityType,
      actor?.branchId ?? null,
      context.traceId,
      addressOf(context),
      entries.map(() => id("aud")),
      entries.map((e) => e.entityId),
      entries.map((e) => JSON.stringify(e.metadata ?? {})),
    ],
  );
}
