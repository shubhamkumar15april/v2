import { RefreshCw } from "lucide-react";

/**
 * Shown instead of an automatic reload when another tab changed this browser's branch or user while this page holds
 * typed input (architecture review AR-01). Saving is refused by the server until the page is reloaded.
 */
export function SessionMovedBanner({ onReload }: { onReload: () => void }) {
  return (
    <div
      role="alert"
      data-testid="session-moved-banner"
      className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-3 border-b border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] px-4 py-2 text-xs font-semibold text-[var(--color-warning-text)]"
    >
      <span>
        Another tab changed the branch or signed-in user. Saving on this page is blocked so nothing lands in the wrong
        branch. Copy anything you typed, then reload.
      </span>
      <button
        type="button"
        onClick={onReload}
        className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-surface)] px-3 py-1 text-[var(--color-text-primary)] hover:bg-[var(--color-bg-hover)]"
      >
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        Reload now
      </button>
    </div>
  );
}
