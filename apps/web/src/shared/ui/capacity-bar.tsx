import { cn } from "../lib/utils";

/** How much of a limit is used, as a thin bar. Decoration only: put the figures in the text beside it. */
export function CapacityBar({
  booked,
  capacity,
  tone,
  className,
}: {
  booked: number;
  capacity: number;
  /** Defaults to blue, and amber once it is full. */
  tone?: "success" | "accent" | "neutral";
  className?: string;
}) {
  const pct = capacity > 0 ? Math.min(100, Math.round((booked / capacity) * 100)) : 0;
  return (
    <span
      aria-hidden="true"
      className={cn("block h-1.5 w-full overflow-hidden rounded-full bg-[var(--color-bg-hover)]", className)}
    >
      <span
        className={cn(
          "block h-full rounded-full",
          tone === "success"
            ? "bg-[var(--color-success)]"
            : tone === "neutral"
              ? "bg-[var(--color-text-secondary)]"
              : !tone && pct >= 100
                ? "bg-[var(--color-warning)]"
                : "bg-[var(--color-chart)]",
        )}
        style={{ width: `${pct}%` }}
      />
    </span>
  );
}
