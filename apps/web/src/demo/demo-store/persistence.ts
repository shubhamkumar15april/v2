import { day } from "../demo-answer-parts";
import { freshDemoState, shiftDemoDates } from "../demo-dates";
import type { DemoState } from "../types";

export const DEMO_STORAGE_KEY = "forge.demo.state.v1";

export function loadInitialDemoState(): DemoState {
  if (typeof window !== "undefined") {
    try {
      const raw = window.sessionStorage.getItem(DEMO_STORAGE_KEY);
      if (raw) {
        return shiftDemoDates(JSON.parse(raw) as DemoState, day());
      }
    } catch {
      // Fallback to fresh fixtures
    }
  }
  return freshDemoState();
}
