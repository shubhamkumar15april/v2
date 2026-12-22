import { AlertTriangle, Lock } from "lucide-react";
import { capacityMessage, type CapacityNotice } from "@/shared/api/capacity";

/** Shown while the server reports a capacity warning (amber) or a read-only lock (red). */
export function CapacityBanner({ notice }: { notice: CapacityNotice }) {
  const locked = notice.level === "locked";
  const Icon = locked ? Lock : AlertTriangle;
  return (
    <div
      role={locked ? "alert" : "status"}
      data-testid="capacity-banner"
      className={
        locked
          ? "flex items-center justify-center gap-2 border-b border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] px-4 py-2 text-xs font-semibold text-[var(--color-danger-text)]"
          : "flex items-center justify-center gap-2 border-b border-[var(--color-warning)]/35 bg-[var(--color-warning-bg)] px-4 py-2 text-xs font-semibold text-[var(--color-warning-text)]"
      }
    >
      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{capacityMessage(notice)}</span>
    </div>
  );
}
