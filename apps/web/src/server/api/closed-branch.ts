import type { Session } from "../domain/access";
import type { Route } from "./context";
import { Problem } from "../domain/problem";

/**
 * Operations a closed branch refuses: everything that starts new business there. An Owner closes a branch with
 * PATCH /branches/{id}; its records stay readable, and work that winds it down (payments on existing invoices, refunds,
 * voids, freezes, cancellations, cash desk, privacy requests, settings) goes on. The contract marks the same operations
 * with `x-forge-closed-branch: refused`, and a test in each backend compares its list with those marks.
 * Mirrored by `ClosedBranchGuard` in .NET.
 *
 * Reviewing a device punch depends on its body, so that handler decides: a punch can still be dismissed.
 */
export const refusedWhenClosed: ReadonlySet<string> = new Set([
  "POST /bookings",
  "POST /check-ins",
  "POST /classes",
  "POST /enrollments",
  "POST /imports/members/preview",
  "POST /imports/{id}/apply",
  "POST /integrations/biometrics/punches/ingest",
  "POST /leads",
  "POST /leads/{id}/convert",
  "POST /members",
  "POST /memberships/{id}/change-plan",
  "POST /memberships/{id}/renew",
  "POST /renewals/auto-run",
  "POST /sales",
]);

export const branchClosedProblem = () =>
  new Problem(
    409,
    "branch-closed",
    "This branch is closed. Its records stay available, but it takes no new sales, members, bookings or check-ins.",
  );

/** The refusal for an operation that starts new business in a closed branch, or null when it may proceed. */
export function closedBranchProblem(
  route: Pick<Route, "method" | "path">,
  session: Pick<Session, "branchClosed"> | null,
): Problem | null {
  return session?.branchClosed && refusedWhenClosed.has(`${route.method} ${route.path}`) ? branchClosedProblem() : null;
}
