import React from "react";
import { Inbox, SearchX } from "lucide-react";
import { cn } from "../lib/utils";
import { Button } from "./button";

/** The one empty-list treatment: an icon, what is missing, why, and the next action. */
export function EmptyState({
  title,
  description,
  action,
  icon: Icon = Inbox,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string; "aria-hidden"?: boolean | "true" | "false" }>;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-2 rounded-xl border border-dashed border-[var(--color-border)] bg-[var(--color-bg-subtle)] px-4 py-8 text-center",
        className,
      )}
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)]">
        <Icon className="h-5 w-5" aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold text-[var(--color-text-primary)]">{title}</p>
      {description ? <p className="max-w-md text-xs text-[var(--color-text-secondary)]">{description}</p> : null}
      {action ? <div className="mt-1 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

/** An empty list that can be searched or filtered: says whether nothing matches (and offers the way out) or nothing exists. */
export function NoMatches({
  what,
  active,
  onClear,
  empty = `No ${what} yet`,
  more = false,
  icon,
}: {
  /** The things listed, in the plural: "members". */
  what: string;
  /** True while a search or a filter narrows the list. */
  active: boolean;
  onClear: () => void;
  /** The title when nothing is filtered. */
  empty?: string;
  /** True when only the rows loaded so far were searched. */
  more?: boolean;
  icon?: React.ComponentProps<typeof EmptyState>["icon"];
}) {
  if (!active) return <EmptyState icon={icon} title={empty} />;
  return (
    <EmptyState
      icon={SearchX}
      title={`No ${what} match`}
      description={
        more
          ? "Only those loaded so far were searched. Load more below, or clear the filters."
          : "Try another search, or clear the filters."
      }
      action={
        <Button type="button" variant="secondary" size="sm" allowOffline onClick={onClear}>
          Clear filters
        </Button>
      }
    />
  );
}
