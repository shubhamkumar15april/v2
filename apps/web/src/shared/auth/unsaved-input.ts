// Answers "has the user typed into this page since its last save?" without a per-screen dirty flag.
//
// When another tab switches branch or user, this tab's screen belongs to the old session (architecture review AR-01).
// A tab with nothing typed simply reloads. A tab holding typed input keeps it on screen instead, under a banner, so
// the user can copy what they entered; the server refuses its writes (409 branch-changed), so nothing lands in the
// wrong branch. Typing counts only on the page where it happened, and a successful save clears it.

export interface UnsavedInputTracker {
  hasUnsavedInput(): boolean;
  clear(): void;
  dispose(): void;
}

// Shell controls (theme, branch picker, search boxes) are not form input worth keeping.
const IGNORED = "header, nav, [role='search'], [data-unsaved-ignore]";

function isFormField(target: EventTarget | null): target is Element {
  if (typeof Element === "undefined" || !(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement) {
    if (target.type === "search" || target.type === "hidden") return false;
  } else if (!(target instanceof HTMLTextAreaElement) && !(target instanceof HTMLSelectElement)) {
    return false;
  }
  return target.closest(IGNORED) === null;
}

export function trackUnsavedInput(doc: Document): UnsavedInputTracker {
  let typedOn: string | null = null;
  const currentPath = () => doc.defaultView?.location.pathname ?? null;
  const onInput = (event: Event) => {
    if (isFormField(event.target)) typedOn = currentPath();
  };
  doc.addEventListener("input", onInput, true);
  doc.addEventListener("change", onInput, true);
  return {
    hasUnsavedInput: () => typedOn !== null && typedOn === currentPath(),
    clear: () => {
      typedOn = null;
    },
    dispose: () => {
      doc.removeEventListener("input", onInput, true);
      doc.removeEventListener("change", onInput, true);
    },
  };
}
