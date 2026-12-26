import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Card, CardTitle } from "@/shared/ui/card";
import type { CommandCenterProps } from "./model";

/** Row 5: the live activity feed. */
export function ActivitySection(props: CommandCenterProps) {
  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <CardTitle>Live activity feed</CardTitle>
          <p className="text-xs text-[var(--color-text-secondary)]">Recent operational events across the gym</p>
        </div>
      </div>

      {props.activityFeed.length === 0 ? (
        <p className="text-xs text-[var(--color-text-secondary)]">No recent events recorded yet.</p>
      ) : (
        <ul className="divide-y divide-[var(--color-border)] text-sm">
          {props.activityFeed.map((ev) => (
            <li key={ev.id} className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
              <div className="flex min-w-0 items-center gap-3">
                <span className="w-10 shrink-0 tabular-nums text-xs text-[var(--color-text-secondary)]">
                  {ev.timeAgo}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-medium text-[var(--color-text-primary)]">{ev.title}</p>
                  <p className="truncate text-xs text-[var(--color-text-secondary)]">{ev.detail}</p>
                </div>
              </div>
              {ev.href ? (
                <Link
                  href={ev.href}
                  className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--color-accent-text)] hover:underline"
                >
                  <span>Open</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
