// Keeps every tab of one browser on the same signed-in user and branch (architecture review AR-01).
//
// The active branch and the user live on the server session, which the session cookie shares across tabs. When one
// tab switches branch or signs in as someone else, the other tabs would keep showing the old branch while their next
// write (a new expense, member or lead) lands in the new one. So a tab that changes the session tells the others over
// a BroadcastChannel, every tab re-checks `/session` (also on focus), and a tab whose user or branch changed leaves
// branch-scoped detail pages and reloads, exactly like the tab that switched.

export const SESSION_CHANNEL = "forge.session";

/**
 * Names the branch a screen was loaded for, on every read and write. The server refuses the request with
 * 409 branch-changed when the session has moved to another branch (server/api/branch-guard.ts).
 */
export const BRANCH_HEADER = "X-Forge-Branch";

export interface SessionIdentity {
  authenticated?: boolean;
  branchId?: string | null;
  user?: { id?: string | null } | null;
}

/** True when both sessions are signed in but belong to a different user or branch. */
export function sessionIdentityChanged(
  previous: SessionIdentity | null | undefined,
  next: SessionIdentity | null | undefined,
): boolean {
  if (!previous?.authenticated || !next?.authenticated) return false;
  return previous.branchId !== next.branchId || (previous.user?.id ?? null) !== (next.user?.id ?? null);
}

/** Auth calls whose success changes the session's user or branch (sign-out has its own storage marker). */
export function changesSessionIdentity(method: string, path: string): boolean {
  if (method.toUpperCase() !== "POST") return false;
  const bare = path.split("?")[0] ?? path;
  return (
    bare === "/api/v1/auth/login" ||
    bare === "/api/v1/auth/switch-branch" ||
    bare === "/api/v1/auth/mfa/challenge" ||
    bare === "/api/v1/auth/otp/verify"
  );
}

/**
 * Where a page goes after the branch changed under it: detail pages show records of the old branch, so they go to
 * their list; `null` means reload the current page.
 */
export function pathAfterBranchChange(pathname: string): string | null {
  if (pathname.startsWith("/members/") && pathname !== "/members/new" && pathname !== "/members/import") {
    return "/members";
  }
  if (pathname.startsWith("/billing/")) return "/billing";
  if (pathname.startsWith("/leads/") && pathname !== "/leads/new") return "/leads";
  if (pathname.startsWith("/classes/") && pathname !== "/classes/new") return "/classes";
  if (pathname.startsWith("/trainers/")) return "/trainers";
  return null;
}

/** Page navigation, kept behind an object so tests can observe it (jsdom's `window.location` cannot be stubbed). */
export const pageNavigation = {
  replace(url: string): void {
    window.location.replace(url);
  },
  reload(): void {
    window.location.reload();
  },
};

/** Leaves branch-scoped pages, or reloads, after the session's user or branch changed. */
export function reloadForSessionChange(): void {
  if (typeof window === "undefined") return;
  const target = pathAfterBranchChange(window.location.pathname);
  if (target) pageNavigation.replace(target);
  else pageNavigation.reload();
}
