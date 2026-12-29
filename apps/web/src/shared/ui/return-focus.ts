import { useRef } from "react";

const FIELD = "input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)";

/**
 * Spread on a `Dialog.Content` that has no `Dialog.Trigger`: Radix then drops the focus when the dialog closes. This
 * gives it back to the button that opened the dialog. With `startInField` the first field has the focus on opening, not
 * the close button; not on touch screens, where that would bring up the keyboard over the form, unless "always".
 * Never put `autoFocus` on a field in such a dialog: Radix then does not know which button opened it.
 */
export function useReturnFocus({ startInField = false }: { startInField?: boolean | "always" } = {}) {
  const opener = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: (event: Event) => {
      opener.current = document.activeElement;
      if (!startInField) return;
      if (startInField !== "always" && !window.matchMedia?.("(pointer: fine)").matches) return;
      const field = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(FIELD);
      if (!field) return;
      event.preventDefault();
      field.focus();
    },
    onCloseAutoFocus: () => {
      const button = opener.current;
      if (button instanceof HTMLElement && button.isConnected) button.focus();
    },
  };
}
