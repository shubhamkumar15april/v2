import type { Session } from "../domain/access";
import type { Route } from "./context";
import { Problem } from "../domain/problem";

/**
 * Request header carrying the branch a screen was loaded for (architecture review P-1, AR-01).
 *
 * The active branch lives on the server session. Another tab can switch it, and an Owner can move an account to other
 * branches while its screens are open. Without this check a screen would then write into the new branch, or show the
 * new branch's records under the old branch's name. The web client sends this header on every read and write; when it
 * no longer matches the session, the request is refused and the tab reloads. The header only ever refuses: which
 * branch a request may use always comes from the session. Clients that do not send it (scripts, download links) are
 * not affected. Mirrored by `BranchGuard` in .NET.
 */
export const branchHeader = "x-forge-branch";

const readMethods = new Set(["GET", "HEAD"]);

/** The refusal for a request sent for a branch that is no longer the session's, or null when it may proceed. */
export function branchChangedProblem(
  method: string,
  route: Pick<Route, "path" | "access">,
  expectedBranchId: string | null,
  session: Pick<Session, "branchId"> | null,
): Problem | null {
  const verb = method.toUpperCase();
  if (verb === "OPTIONS") return null;
  // Sign-in, branch switch, MFA and sign-out change or end the session themselves.
  if (route.access === "public" || route.path.startsWith("/auth/") || route.path === "/session") return null;
  const expected = expectedBranchId?.trim();
  if (!expected || !session || expected === session.branchId) return null;
  return new Problem(
    409,
    "branch-changed",
    readMethods.has(verb)
      ? "Your active branch has changed. Reload this page."
      : "Your active branch was changed in another tab. Reload this page before saving.",
  );
}
