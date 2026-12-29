import type { Context } from "../api/context";

/**
 * Signs somebody out everywhere: every open session ends, and so does a sign-in that still waits for its second step.
 * The one way to do it, whatever the reason. In .NET: IUserSessions.EndAllAsync.
 */
export async function endUserSessions(context: Pick<Context, "db">, userId: string, reason: string): Promise<void> {
  await context.db.rows(
    "UPDATE forge.sessions SET revoked_at=now(),revoke_reason=$2 WHERE user_id=$1 AND revoked_at IS NULL",
    [userId, reason],
  );
  await context.db.rows("UPDATE forge.mfa_challenges SET consumed_at=now() WHERE user_id=$1 AND consumed_at IS NULL", [
    userId,
  ]);
}

/** Ends one session by its id: a sign-out, a new sign-in on the same device, or too many wrong passwords. */
export async function endThisSession(context: Pick<Context, "db">, sessionId: string, reason: string): Promise<void> {
  await context.db.rows(
    "UPDATE forge.sessions SET revoked_at=now(),revoke_reason=$2 WHERE id=$1 AND revoked_at IS NULL",
    [sessionId, reason],
  );
}

/**
 * Ends one session of one person. A session that had already ended keeps the time and reason it ended for. False when
 * the person has no such session.
 */
export async function endSession(
  context: Pick<Context, "db">,
  sessionId: string,
  userId: string,
  reason: "owner_revoked" | "user_revoked",
): Promise<boolean> {
  const row = await context.db.one(
    `UPDATE forge.sessions SET revoked_at=coalesce(revoked_at,now()),revoke_reason=coalesce(revoke_reason,$3)
     WHERE id=$1 AND user_id=$2 RETURNING id`,
    [sessionId, userId, reason],
  );
  return row !== undefined;
}
