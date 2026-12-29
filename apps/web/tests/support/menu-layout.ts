import { vi } from "vitest";

/** What a Radix menu asks of the browser to place itself, and jsdom does not have. Undo: `vi.unstubAllGlobals()`. */
export function stubMenuLayout(): void {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView ??= () => {};
}
