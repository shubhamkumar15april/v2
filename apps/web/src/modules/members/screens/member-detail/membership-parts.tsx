"use client";

// Small membership and standing controls shared by the server and demo profiles; the views pass the actions.
import React from "react";
import { Button } from "@/shared/ui/button";
import { formatDate } from "@/shared/lib/format";

/** WF-18: one switch showing the current choice. The next invoice is raised by itself; nothing is charged. */
export function AutoRenewSwitch({
  on,
  busy = false,
  onChange,
}: {
  on: boolean;
  busy?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
      <input
        type="checkbox"
        role="switch"
        checked={on}
        disabled={busy}
        onChange={(e) => onChange(e.target.checked)}
        className="h-5 w-5 accent-[var(--color-accent)]"
      />
      <span>
        <span className="font-medium">Renew automatically</span>
        <span className="block text-xs text-[var(--color-text-secondary)]">
          {on ? "On: the next invoice is raised before the plan ends. Nothing is charged." : "Off: the desk renews it."}
        </span>
      </span>
    </label>
  );
}

/** The auto-renew choice while Edit mode is off. */
export function AutoRenewStatus({ on }: { on: boolean }) {
  return (
    <p className="border-t border-[var(--color-border)] pt-3 text-sm text-[var(--color-text-secondary)]">
      Renews automatically: <strong className="text-[var(--color-text-primary)]">{on ? "On" : "Off"}</strong>
    </p>
  );
}

/** A freeze that starts later: when it runs, and the button to call it off. */
export function PlannedFreezeNotice({
  freeze,
  busy = false,
  onCallOff,
}: {
  freeze: { startDate: string; plannedResumeDate: string };
  busy?: boolean;
  /** Left out for roles that only read. */
  onCallOff?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-subtle)] p-3 text-sm">
      <p>
        Freeze planned from <strong>{formatDate(freeze.startDate)}</strong> to{" "}
        <strong>{formatDate(freeze.plannedResumeDate)}</strong>.
      </p>
      {onCallOff ? (
        <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={onCallOff}>
          Call off freeze
        </Button>
      ) : null}
    </div>
  );
}

/** WF-04 (management): marks a member without a running plan as having left, or brings them back. */
export function LeftGymControls({
  left,
  busy = false,
  onChange,
}: {
  left: boolean;
  busy?: boolean;
  onChange: (status: "active" | "inactive") => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3 text-sm">
      <p className="text-[var(--color-text-secondary)]">
        {left
          ? "This member has left the gym. A new plan brings them back too."
          : "Has this member left? Their records stay; they leave the everyday lists and reminders."}
      </p>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={busy}
        onClick={() => onChange(left ? "active" : "inactive")}
      >
        {left ? "Bring back" : "Mark as left"}
      </Button>
    </div>
  );
}
