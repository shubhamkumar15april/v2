import type { Context } from "../api/context";
import type { Session } from "../domain/access";
import { id } from "../platform/crypto";
import { insert } from "../platform/postgres";

export async function audit(
  context: Context,
  action: string,
  entityType: string,
  entityId: string,
  metadata: Record<string, unknown> = {},
  actor: Pick<Session, "userId" | "role" | "branchId"> | null = context.session,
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
    ip_address: null,
    metadata: JSON.stringify(metadata),
  });
}
