import React from "react";

/** The asterisk after a required field's label. Hidden from screen readers: the input's `required` attribute says it. */
export function RequiredMark() {
  return (
    <span aria-hidden="true" className="ml-0.5 text-[var(--color-danger-text)]">
      *
    </span>
  );
}
