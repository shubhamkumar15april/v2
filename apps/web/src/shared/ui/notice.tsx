import React from "react";

/** Shared input styling for the small back-office forms. */
export const fieldClass = "field w-full";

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
