import "server-only";
import { escapeLiteral } from "pg";
import type { Session } from "../domain/access";

/**
 * Whose rows this work may see. PostgreSQL enforces it below every query (row-level security,
 * infra/supabase/migrations/20261229093000_row_level_security_policies.sql); without a scope it shows nothing.
 */
export type DataScope =
  | { purpose: "session"; organizationId: string | null; branchIds: readonly string[] }
  /** Before anybody is known: accounts, sessions and invitations, but no gym records. */
  | { purpose: "sign-in" }
  /** Scheduled work and the first setup, which belong to no one person. */
  | { purpose: "system" };

/** Off until the policies are in the database; switch it on everywhere before the database enforces them. */
export const rowSecurityOn = () => process.env.FORGE_ROW_SECURITY?.trim().toLowerCase() === "on";

/** One branch and nothing else, for work that a branch's own address or schedule started. */
export const branchScope = (branchId: string): DataScope => ({
  purpose: "session",
  organizationId: null,
  branchIds: [branchId],
});

/** The branches the signed-in person may open, and `added` ones made in this request. An API key has its one branch. */
export const sessionScope = (session: Session, ...added: string[]): DataScope => ({
  purpose: "session",
  organizationId: session.reach?.organizationId ?? null,
  branchIds: [...(session.reach?.branchIds ?? [session.branchId]), ...added],
});

/** From here on, `db` works on the rows of `scope` only. Does nothing while row-level security is off. */
export async function limitTo(db: { limitTo(scope: DataScope): Promise<void> }, scope: DataScope): Promise<void> {
  if (rowSecurityOn()) await db.limitTo(scope);
}

/**
 * Runs `work` where the rows of every organization show, as they do at sign-in, and goes back to the signed-in person's
 * own scope. For questions about somebody who may also belong elsewhere; never put what it finds in an answer.
 */
export async function acrossOrganizations<T>(
  context: { db: { limitTo(scope: DataScope): Promise<void> }; session: Session | null },
  work: () => Promise<T>,
): Promise<T> {
  const { db, session } = context;
  // Nobody is signed in, so the scope is that of sign-in already.
  if (!session) return work();
  await limitTo(db, { purpose: "sign-in" });
  let result: T;
  try {
    result = await work();
  } catch (error) {
    // In a transaction that has failed even this statement fails; the first error is the one to report.
    await limitTo(db, sessionScope(session)).catch(() => undefined);
    throw error;
  }
  await limitTo(db, sessionScope(session));
  return result;
}

/** Names the scope for the current transaction only, so it is safe on a pooled connection. */
export function scopeSql(scope: DataScope): string {
  const branchIds = scope.purpose === "session" ? scope.branchIds : [];
  if (branchIds.some((id) => id.includes(","))) throw new Error("A branch id cannot contain a comma");
  const settings = {
    purpose: scope.purpose,
    organization_id: (scope.purpose === "session" && scope.organizationId) || "",
    branch_ids: branchIds.join(","),
  };
  return `SELECT ${Object.entries(settings)
    .map(([name, value]) => `set_config('forge.${name}',${escapeLiteral(value)},true)`)
    .join(",")}`;
}
