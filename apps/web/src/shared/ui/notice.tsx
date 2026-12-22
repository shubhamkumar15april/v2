import React from "react";

/** Shared input styling for the small back-office forms. */
export const fieldClass =
  "min-h-11 w-full rounded-md border border-[var(--color-border)] bg-transparent px-3 py-2 text-sm";

/** An inline error (role=alert) or success (role=status) message. */
export function Notice({ tone, children }: { tone: "error" | "success"; children: React.ReactNode }) {
  if (!children) return null;
  return tone === "error" ? (
    <p
      role="alert"
      className="rounded-lg border border-[var(--color-danger)]/35 bg-[var(--color-danger-bg)] p-3 text-sm text-[var(--color-danger-text)]"
    >
      {children}
    </p>
  ) : (
    <p
      role="status"
      className="rounded-lg border border-[var(--color-success)]/35 bg-[var(--color-success-bg)] p-3 text-sm text-[var(--color-success-text)]"
    >
      {children}
    </p>
  );
}
