import { useSyncExternalStore } from "react";
import { storageName } from "@/shared/config/mode";

const key = (branchId: string) => storageName(`last-plan:${branchId}`);
const never = () => () => {};

/** The plan last enrolled at this branch on this device, as the Plan step's default; "" when there is none. */
export function useLastPlan(branchId: string): string {
  return useSyncExternalStore(
    never,
    () => {
      try {
        return window.localStorage.getItem(key(branchId)) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );
}

export function rememberPlan(branchId: string, planVersionId: string): void {
  try {
    window.localStorage.setItem(key(branchId), planVersionId);
  } catch {
    // Private windows may refuse storage; the default is then the first plan.
  }
}
