import { useSyncExternalStore } from "react";

const never = () => () => {};
const onApple = () => /Mac|iPhone|iPad/.test(navigator.platform);

/** The keys that open the search, as this computer names them. */
export function useSearchShortcut(): string {
  return useSyncExternalStore(never, onApple, () => false) ? "⌘K" : "Ctrl K";
}
