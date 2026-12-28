// A temporary password (new account, password reset) works for 72 hours. The deadline counts only while the person still
// has to choose their own password. A database without the column has no deadline, as before.
import type { Context } from "../../api/context";
import { Problem } from "../../domain/problem";

/** The deadline of `forge.users u`, or null: a password of their own, or no column yet. */
export const temporaryPasswordDeadline = `CASE WHEN u.must_change_password THEN
  (to_jsonb(u)->>'temporary_password_expires_at')::timestamptz END`;

/** Starts the 72 hours, in the transaction that hands the password out. */
export async function startTemporaryPassword(context: Context, userId: string): Promise<Date | null> {
  const ready = await context.db.one(
    `SELECT 1 FROM pg_attribute WHERE attrelid='forge.users'::regclass AND attname='temporary_password_expires_at'
      AND NOT attisdropped`,
    [],
  );
  if (!ready) return null;
  const row = await context.db.one<{ expiresAt: Date }>(
    `UPDATE forge.users SET temporary_password_expires_at=now()+interval '72 hours' WHERE id=$1
      RETURNING temporary_password_expires_at AS "expiresAt"`,
    [userId],
  );
  return row?.expiresAt ?? null;
}

/** Call only once the password proved right: before that, the answer would tell a stranger the account exists. */
export function refuseExpiredTemporaryPassword(deadline: Date | null | undefined): void {
  if (!deadline || +deadline > Date.now()) return;
  throw new Problem(
    403,
    "temporary-password-expired",
    "This temporary password has expired. Ask your gym to reset your password.",
  );
}
