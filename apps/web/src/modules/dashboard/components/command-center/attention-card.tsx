import Link from "next/link";
import { ArrowRight, CircleCheck } from "lucide-react";
import type { useOwnerAlerts } from "@/shared/layout/use-owner-alerts";
import type { AttentionLine } from "@/shared/api/attention";
import { Button } from "@/shared/ui/button";
import { Card, CardTitle } from "@/shared/ui/card";
import { cn } from "@/shared/lib/utils";

const DOT = {
  danger: "bg-[var(--color-danger)]",
  warning: "bg-[var(--color-warning)]",
  info: "bg-[var(--color-info)]",
} as const;

/**
 * "Needs attention": the bell's list (shared/api/attention.ts) plus what only the desk's own reads show. Only real
 * work is listed; with none, it says so once.
 */
export function AttentionCard({
  lines,
  ownerAlerts,
  deskFailed,
  waitingForDesk = false,
}: {
  lines: readonly AttentionLine[];
  ownerAlerts: ReturnType<typeof useOwnerAlerts>;
  /** The page's own read failed (the page says so); the list must not claim there is nothing to do. */
  deskFailed: boolean;
  /** Something that can add a line is still on its way. */
  waitingForDesk?: boolean;
}) {
  const failed = ownerAlerts.enabled && ownerAlerts.status === "error";
  const waiting = waitingForDesk || (ownerAlerts.enabled && ownerAlerts.status === "loading");
  return (
    <Card role="region" aria-labelledby="needs-attention-heading">
      <div className="flex items-center justify-between gap-2">
        <CardTitle id="needs-attention-heading">Needs attention</CardTitle>
        {ownerAlerts.enabled ? (
          <Link
            href="/settings/desk#alerts"
            className="inline-flex min-h-11 items-center text-xs font-medium text-[var(--color-accent-text)] hover:underline sm:min-h-0"
          >
            Alert settings
          </Link>
        ) : null}
      </div>
      {failed ? (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-xs"
        >
          <span className="text-[var(--color-danger-text)]">Could not load the owner alerts.</span>
          <Button type="button" size="sm" variant="secondary" onClick={ownerAlerts.refresh}>
            Try again<span className="sr-only">: owner alerts</span>
          </Button>
        </div>
      ) : null}
      {lines.length > 0 ? (
        <ul className="mt-2 divide-y divide-[var(--color-border)] text-sm">
          {lines.map((line) => (
            <li key={line.id} className="flex min-w-0 items-center justify-between gap-3 py-2.5 last:pb-0">
              <div className="flex min-w-0 items-start gap-2.5">
                <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", DOT[line.tone])} aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-medium text-[var(--color-text-primary)]">{line.title}</p>
                  <p className="text-xs text-[var(--color-text-secondary)]">{line.detail}</p>
                </div>
              </div>
              <Link
                href={line.href}
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg text-sm text-[var(--color-text-secondary)] transition-colors hover:text-[var(--color-accent-text)] sm:min-h-9"
              >
                <span>{line.actionLabel}</span>
                <span className="sr-only">: {line.title}</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : waiting ? (
        <p role="status" className="py-10 text-center text-sm text-[var(--color-text-secondary)]">
          Checking…
        </p>
      ) : failed || deskFailed ? null : (
        <div className="flex flex-col items-center gap-2 py-8 text-center text-sm">
          <CircleCheck className="h-6 w-6 text-[var(--color-success)]" aria-hidden="true" />
          <p className="font-medium text-[var(--color-text-primary)]">All caught up</p>
          <p className="max-w-60 text-xs text-[var(--color-text-secondary)]">
            {ownerAlerts.enabled && ownerAlerts.allOff
              ? "Your owner alerts are switched off. Turn them on in Alert settings."
              : "Overdue dues, plans about to end, follow-ups and repairs will show here."}
          </p>
        </div>
      )}
    </Card>
  );
}
