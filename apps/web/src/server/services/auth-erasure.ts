// Removing the sign-in identity of an erased member. The task row is written with the erasure itself, so a sign-in
// service that is down delays the removal but cannot lose it (AuthErasureTask in .NET).
import type { Context } from "../api/context";
import { Problem } from "../domain/problem";
import { authAdmin } from "../platform/supabase-auth";

interface ErasureTask {
  auth_user_id: string;
  member_id: string;
}

const RUN_LIMIT = 50;

/** True once the identity is gone; an identity that was never there counts as gone. */
async function erase(context: Pick<Context, "db">, task: ErasureTask): Promise<boolean> {
  const deleted = await authAdmin().deleteUser(task.auth_user_id);
  if (deleted.error && deleted.error.status !== 404) return false;
  await context.db.rows("DELETE FROM forge.auth_erasure_tasks WHERE auth_user_id=$1 AND member_id=$2", [
    task.auth_user_id,
    task.member_id,
  ]);
  return true;
}

/** After the commit: removes the member's identities now, or answers 503 with `detail` and leaves them to the job. */
export async function eraseMemberIdentities(context: Context, memberId: string, detail: string): Promise<void> {
  const tasks = await context.db.rows<ErasureTask>(
    "SELECT auth_user_id,member_id FROM forge.auth_erasure_tasks WHERE member_id=$1",
    [memberId],
  );
  for (const task of tasks) if (!(await erase(context, task))) throw new Problem(503, "auth-unavailable", detail);
}

/** The job: oldest first, and it stops at the first refusal so an outage is not hammered. */
export async function finishIdentityErasures(context: Pick<Context, "db">): Promise<number> {
  const tasks = await context.db.rows<ErasureTask>(
    `SELECT auth_user_id,member_id FROM forge.auth_erasure_tasks ORDER BY created_at,auth_user_id LIMIT ${RUN_LIMIT}`,
  );
  let erased = 0;
  for (const task of tasks) {
    if (!(await erase(context, task)))
      throw new Problem(503, "auth-unavailable", "The sign-in service did not answer; the rest stays queued.");
    erased += 1;
  }
  return erased;
}
