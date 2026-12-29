"use client";

// The Edit mode switch: a saved record opens read-only and is changed only while the switch is on
// (docs/architecture/navigation.md, "Edit mode"). Everyday work (check-in, payment, renewal, booking) never needs it.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "../lib/utils";
import { ConfirmDialog } from "./confirm-dialog";

export interface EditMode {
  on: boolean;
  /** True once something was typed that is not saved yet. */
  dirty: boolean;
  /** Asks first when something typed would be lost. */
  request: (on: boolean) => void;
  /** Turns it off without asking: the change was saved, or the person cancelled the form itself. */
  finish: () => void;
  /** Marks what was typed as saved while staying in edit mode. */
  saved: () => void;
  markDirty: () => void;
  confirming: boolean;
  keepEditing: () => void;
}

/** `onOff` runs whenever the switch goes off, for a form that must go back to the stored values. */
export function useEditMode(initial = false, onOff?: () => void): EditMode {
  const [on, setOn] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const onOffRef = useRef(onOff);
  useEffect(() => {
    onOffRef.current = onOff;
  });

  const finish = useCallback(() => {
    onOffRef.current?.();
    setOn(false);
    setDirty(false);
    setConfirming(false);
  }, []);
  const request = useCallback(
    (next: boolean) => {
      if (next) setOn(true);
      else if (dirty) setConfirming(true);
      else finish();
    },
    [dirty, finish],
  );
  const markDirty = useCallback(() => setDirty(true), []);
  const saved = useCallback(() => setDirty(false), []);
  const keepEditing = useCallback(() => setConfirming(false), []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return useMemo(
    () => ({ on, dirty, request, finish, saved, markDirty, confirming, keepEditing }),
    [on, dirty, request, finish, saved, markDirty, confirming, keepEditing],
  );
}

/** The on/off switch for a page header. Render it only for people who may change the record. */
export function EditModeSwitch({
  mode,
  disabled = false,
  label = "Edit mode",
}: {
  mode: EditMode;
  disabled?: boolean;
  /** Says what it opens when that is only one thing, such as "Edit prices". */
  label?: string;
}) {
  return (
    <>
      <button
        type="button"
        role="switch"
        aria-checked={mode.on}
        aria-label={label}
        disabled={disabled}
        onClick={() => mode.request(!mode.on)}
        className={cn(
          "inline-flex min-h-11 items-center gap-2.5 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-accent)] disabled:opacity-50",
          mode.on
            ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-accent-text)]"
            : "border-[var(--color-border)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] hover:bg-[var(--color-bg-subtle)]",
        )}
      >
        <span aria-hidden="true">{label}</span>
        <span
          aria-hidden="true"
          className={cn(
            "relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors",
            mode.on ? "bg-[var(--color-accent)]" : "bg-[var(--color-border-strong)]",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform",
              mode.on && "translate-x-4",
            )}
          />
        </span>
        <span aria-hidden="true" className="hidden w-6 text-left text-xs sm:inline">
          {mode.on ? "On" : "Off"}
        </span>
      </button>
      <ConfirmDialog
        open={mode.confirming}
        onOpenChange={(open) => {
          if (!open) mode.keepEditing();
        }}
        title="Leave without saving?"
        description="You have typed changes that are not saved yet."
        consequence="Turning Edit mode off drops them."
        confirmLabel="Drop changes"
        onConfirm={mode.finish}
      />
    </>
  );
}

/** Wraps the fields that are open while Edit mode is on, so that turning it off can warn about unsaved typing. */
export function EditableArea({
  mode,
  className,
  children,
}: {
  mode: EditMode;
  className?: string;
  children: React.ReactNode;
}) {
  if (!mode.on) return null;
  return (
    <div className={className} onChange={mode.markDirty}>
      {children}
    </div>
  );
}
