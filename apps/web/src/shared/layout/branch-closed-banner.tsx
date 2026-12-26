import Link from "next/link";
import { Lock } from "lucide-react";

/** Shown on every page while the current branch is closed. The server refuses new business there (`branch-closed`). */
export function BranchClosedBanner({ canManage }: { canManage: boolean }) {
  return (
    <div
      role="status"
      data-testid="branch-closed-banner"
      className="flex flex-wrap items-center justify-center gap-2 border-b border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] px-4 py-2 text-xs font-semibold text-[var(--color-warning-text)]"
    >
      <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        This branch is closed. Its records stay available, but it takes no new sales, members, bookings or check-ins.
      </span>
      {canManage ? (
        <Link href="/branches" className="underline">
          Manage branches
        </Link>
      ) : null}
    </div>
  );
}
